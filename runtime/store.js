import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { validate } from '../docs/lib/contract.js'
import { report } from '../docs/lib/engine.js'
import { rulebook } from '../docs/lib/rules.js'

export const utcDay = () => new Date().toISOString().slice(0, 10)
// Rules belong to the operator. An incoming event can never bring or change them.
export function store(path = 'data/outcomeops.sqlite', rules) {
  const book = rulebook(rules)
  if (path !== ':memory:')
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS events (
      day TEXT, id TEXT, revision INTEGER NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY(day,id));
    CREATE TABLE IF NOT EXISTS receipts(day TEXT, ref TEXT, id TEXT, PRIMARY KEY(day,ref));
    CREATE INDEX IF NOT EXISTS receipt_by_run ON receipts(day,id);
    CREATE TABLE IF NOT EXISTS totals(day TEXT PRIMARY KEY,n INTEGER,nledger INTEGER,nsignals INTEGER);
    CREATE TABLE IF NOT EXISTS history (
      seq INTEGER PRIMARY KEY, at TEXT, kind TEXT, value TEXT);
    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY, created INTEGER, state TEXT, plan TEXT);
    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY, at TEXT, label TEXT, body TEXT, settings TEXT);`)
  const put = db.prepare(`INSERT INTO events VALUES (?,?,?,?)
    ON CONFLICT(day,id) DO UPDATE SET revision=excluded.revision,body=excluded.body
    WHERE excluded.revision>events.revision`)
  const previous = db.prepare(
    'SELECT revision,body FROM events WHERE day=? AND id=?',
  )
  const remove = db.prepare('DELETE FROM receipts WHERE day=? AND id=?')
  const reserve = db.prepare('INSERT INTO receipts VALUES (?,?,?)')
  const increment = db.prepare(`INSERT INTO totals VALUES(?,?,?,?)
   ON CONFLICT(day) DO UPDATE SET n=n+excluded.n,nledger=nledger+excluded.nledger,nsignals=nsignals+excluded.nsignals`)
  const counts = db.prepare('SELECT * FROM totals WHERE day=?')
  function log(kind, value) {
    db.prepare('INSERT INTO history(at,kind,value) VALUES(?,?,?)').run(
      new Date().toISOString(),
      kind,
      JSON.stringify(value),
    )
  }
  function history(kind) {
    const sql =
      'SELECT * FROM history ' +
      (kind ? 'WHERE kind=? ' : '') +
      'ORDER BY seq DESC LIMIT 50'
    return db
      .prepare(sql)
      .all(...(kind ? [kind] : []))
      .map((r) => ({ ...r, value: JSON.parse(r.value) }))
  }
  // Every event is the complete latest state for ONE operation. Retry delivery is harmless.
  function ingest(batch) {
    if (!Array.isArray(batch) || !batch.length || batch.length > 10000)
      throw Error('Invalid batch')
    const days = new Set()
    let changed = 0
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const { date, revision, run, ledger, signals } of batch) {
        if (!Number.isSafeInteger(revision) || revision < 1)
          throw Error('Invalid revision')
        validate({ schema: 1, date, runs: [run], ledger, signals }, book)
        if (
          date > utcDay() ||
          [run, ...ledger, ...signals].some(
            (e) => Date.parse(date) + e.minute * 60000 > Date.now(),
          )
        )
          throw Error('Future event')
        const body = JSON.stringify({ run, ledger, signals })
        const old = previous.get(date, run.id)
        const result = put.run(date, run.id, revision, body)
        // PostgreSQL JSONB can reorder object keys from the original Kafka payload.
        if (
          !result.changes &&
          old.revision === revision &&
          old.body !== body &&
          !isDeepStrictEqual(JSON.parse(old.body), JSON.parse(body))
        )
          throw Error('Revision conflict')
        if (result.changes) {
          const last = old ? JSON.parse(old.body) : { ledger: [], signals: [] }
          if (old) remove.run(date, run.id)
          for (const entry of ledger) reserve.run(date, entry.ref, run.id)
          increment.run(
            date,
            old ? 0 : 1,
            ledger.length - last.ledger.length,
            signals.length - last.signals.length,
          )
          changed++
          days.add(date)
        }
      }
      if (changed) {
        for (const day of days) {
          const { n, nledger, nsignals } = counts.get(day)
          if (n > 10000 || nledger > 30000 || nsignals > 30000)
            throw Error('Snapshot limit exceeded')
        }
      }
      db.exec('COMMIT')
      return { changed }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function snapshot(date) {
    const entries = db
      .prepare('SELECT body FROM events WHERE day=? ORDER BY id')
      .all(date)
    if (!entries.length) return null
    const data = {
      schema: 1,
      date,
      ...(rules ? { rules } : {}),
      asOf:
        date === utcDay() ? Math.floor((Date.now() % 86400000) / 60000) : 1439,
      runs: [],
      ledger: [],
      signals: [],
    }
    for (const entry of entries) {
      const obj = JSON.parse(entry.body)
      data.runs.push(obj.run)
      data.ledger.push(...obj.ledger)
      data.signals.push(...obj.signals)
    }
    return data
  }
  const dates = () =>
    db
      .prepare(
        'SELECT day,COUNT(*) AS n FROM events GROUP BY day ORDER BY day DESC LIMIT 31',
      )
      .all()
  function save(data, settings, label) {
    const stats = report(data, settings)
    const id = db
      .prepare('INSERT INTO reports(at,label,body,settings) VALUES(?,?,?,?)')
      .run(
        new Date().toISOString(),
        label,
        JSON.stringify(data),
        JSON.stringify(stats.policy),
      ).lastInsertRowid
    log('snapshot', {
      id,
      label,
      date: data.date,
      verified: stats.metrics.verified,
      total: stats.metrics.n,
    })
    return { id }
  }
  function restore(id) {
    const r = db.prepare('SELECT * FROM reports WHERE id=?').get(id)
    if (!r) throw Error('Unknown report')
    return { snapshot: JSON.parse(r.body), settings: JSON.parse(r.settings) }
  }
  function propose(plan) {
    const id = randomUUID(),
      created = Date.now()
    db.prepare("INSERT INTO approvals VALUES(?,?,'proposed',?)").run(
      id,
      created,
      JSON.stringify(plan),
    )
    log('proposed', { id, ...plan })
    return { id, created, plan }
  }
  function transition(id, from, to) {
    const res = db
      .prepare('UPDATE approvals SET state=? WHERE id=? AND state=?')
      .run(to, id, from)
    if (!res.changes) throw Error('Stale approval')
    log(to, { id })
  }
  const plans = () =>
    db
      .prepare('SELECT * FROM approvals ORDER BY created DESC LIMIT 20')
      .all()
      .map((r) => ({ ...r, plan: JSON.parse(r.plan) }))
  function monitor() {
    const date = dates()[0]?.day
    if (!date) return null
    const stats = report(snapshot(date))
    const state = {
      date,
      metrics: stats.metrics,
      readiness: stats.readiness.map(({ name, mode }) => ({ name, mode })),
    }
    if (
      JSON.stringify(history('assessment')[0]?.value) !== JSON.stringify(state)
    )
      log('assessment', state)
    return state
  }
  return {
    ingest,
    snapshot,
    monitor,
    dates,
    log,
    history,
    save,
    restore,
    propose,
    transition,
    plans,
    close: () => db.close(),
  }
}
