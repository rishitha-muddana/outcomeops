import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { server } from '../server.js'
import { store } from '../runtime/store.js'
import { runtime, admission } from '../runtime/control.js'
import { proposeScale, decide } from '../runtime/cluster.js'
import {
  investigateWithModel,
  billing,
  compareModels,
} from '../runtime/agent.js'
import { sample } from '../docs/lib/sample.js'
import { benchmark } from '../docs/lib/benchmark.js'
import { metrics, verify } from '../docs/lib/engine.js'
const data = sample(),
  date = '2024-02-01'
const event = {
  date,
  revision: 1,
  run: data.runs[0],
  ledger: [data.ledger[0]],
  signals: [],
}
const minimal = {
  schema: 1,
  date,
  runs: [event.run],
  ledger: event.ledger,
  signals: [],
}

test('a JSONB round trip can reorder keys without changing a Kafka revision', (t) => {
  const db = store(':memory:')
  t.after(() => db.close())
  const reverse = (obj) => Object.fromEntries(Object.entries(obj).reverse())
  const reordered = {
    ...event,
    run: reverse(event.run),
    ledger: event.ledger.map(reverse),
  }
  assert.equal(db.ingest([event]).changed, 1)
  assert.equal(db.ingest([reordered]).changed, 0)
  assert.throws(
    () =>
      db.ingest([{ ...reordered, run: { ...reordered.run, attempts: 99 } }]),
    /Revision conflict/,
  )
  assert.deepEqual(db.snapshot(date).runs, [event.run])
})

test('SQLite persists history, skips duplicate deliveries and rejects conflicting revisions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ops-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'test.sqlite')
  let db = store(file)
  assert.equal(db.ingest([event, event]).changed, 1)
  assert.throws(() => db.ingest([{ ...event, ledger: [] }]))
  const other = {
    ...event,
    run: { ...event.run, id: 'two' },
    ledger: event.ledger.map((e) => ({ ...e, id: 'two' })),
  }
  assert.throws(() => db.ingest([other]))
  assert.throws(() =>
    db.ingest([
      { ...other, ledger: [] },
      { ...event, run: null },
    ]),
  )
  assert.equal(db.dates()[0].n, 1)
  assert.equal(db.monitor().metrics.verified, 1)
  db.monitor()
  assert.equal(db.history('assessment').length, 1)
  const saved = db.save(minimal, { review: 2 }, 'snapshot')
  db.close()
  db = store(file)
  assert.equal(db.restore(saved.id).settings.review, 2)
  db.ingest([{ ...event, revision: 2, ledger: [] }, event])
  assert.equal(db.monitor().metrics.verified, 0)
  assert.equal(db.history('assessment').length, 2)
  assert.equal(db.snapshot(date).ledger.length, 0)
  db.close()
})
test('cutoff handling and actual provider charges', () => {
  const observed = { ...minimal, ledger: [], asOf: 10 }
  assert.equal(verify(observed)[0].status, 'Pending')
  assert.equal(verify({ ...observed, asOf: 31 })[0].status, 'Missing')
  const priced = { ...minimal, runs: [{ ...event.run, providerUsd: 0.67 }] }
  assert.equal(metrics(verify(priced)).inference, 0.67)
  assert.throws(() => verify({ ...minimal, asOf: -1 }))
  assert.throws(() =>
    verify({ ...minimal, runs: [{ ...event.run, providerUsd: -1 }] }),
  )
})
test('admission is fail-closed for stale evidence and non-read actions', () => {
  const at = new Date(data.date + 'T23:59:00Z')
  assert.equal(admission(data, 'Statement', at).allowed, true)
  assert.equal(admission(data, 'Refund', at).allowed, false)
  assert.equal(admission(null, 'Statement', at).allowed, false)
  assert.equal(
    admission(data, 'Statement', new Date(at.getTime() + 86400000)).allowed,
    false,
  )
})
function deployment(failure = false) {
  const kube = {
    enabled: true,
    target: 'demo',
    uid: 'test',
    generation: 2,
    rv: '1',
    desired: 1,
    observed: 2,
    updated: 1,
    ready: 1,
    available: 1,
  }
  const changes = []
  return {
    target: 'demo',
    enabled: true,
    changes,
    kube,
    read: async () => ({ ...kube }),
    scale: async (current, to) => {
      assert.equal(current.rv, kube.rv)
      changes.push(to)
      kube.rv = String(+kube.rv + 1)
      kube.generation++
      kube.desired = to
      if (!failure || to === 1)
        Object.assign(kube, {
          ready: to,
          updated: to,
          available: to,
          observed: kube.generation,
        })
    },
  }
}
const fast = { polls: 2, delay: 1 }
test('human approval is bound to version, replica count, target and a single execution', async () => {
  const db = store(':memory:'),
    k = deployment()
  const plan = await proposeScale(db, k)
  await assert.rejects(() => decide(db, k, plan.id, 'SCALE 3', fast))
  assert.equal(k.changes.length, 0)
  assert.equal(await decide(db, k, plan.id, 'SCALE 2', fast), 'verified')
  await assert.rejects(() => decide(db, k, plan.id, 'SCALE 2', fast))
  assert.deepEqual(k.changes, [2])
  const stale = await proposeScale(db, k)
  k.kube.rv = '42'
  assert.equal(await decide(db, k, stale.id, 'SCALE 3', fast), 'stale')
  await assert.rejects(() => proposeScale(db, { ...k, enabled: false }))
  db.close()
})
test('failed readiness rolls back and independently verifies original count', async () => {
  const db = store(':memory:'),
    k = deployment(true)
  const approval = await proposeScale(db, k)
  assert.equal(
    await decide(db, k, approval.id, 'SCALE 2', fast),
    'rollback verified',
  )
  assert.deepEqual(k.changes, [2, 1])
  db.close()
})
test('concurrent external updates suppress rollback', async () => {
  const db = store(':memory:'),
    k = deployment(true),
    approval = await proposeScale(db, k)
  const scale = k.scale
  k.scale = async (...args) => {
    await scale(...args)
    k.kube.generation++
  }
  assert.equal(
    await decide(db, k, approval.id, 'SCALE 2', fast),
    'concurrent change',
  )
  assert.deepEqual(k.changes, [2])
  db.close()
})
test('billing uses project-scoped pages and rejects mismatched records', async () => {
  const env = { BILLING_PROJECT: 'demo', BILLING_ADMIN_KEY: 'test' }
  const page = (project_id) => async (url) => {
    const first = !new URL(url).searchParams.has('page')
    return Response.json({
      has_more: first,
      next_page: 'next',
      data: [
        { results: [{ project_id, amount: { currency: 'usd', value: 5 } }] },
      ],
    })
  }
  assert.equal((await billing(env, date, page('demo'))).usd, 10)
  await assert.rejects(() => billing(env, date, page('other')))
})
async function listen(app, t) {
  await new Promise((r) => app.listen(0, '127.0.0.1', r))
  t.after(() => app.close())
  return 'http://127.0.0.1:' + app.address().port
}
test('model boundary excludes raw account and transaction details, scores real requests', async (t) => {
  const requests = []
  const fake = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    requests.push(body)
    res.end(
      JSON.stringify({
        choices: [{ message: { content: 'FIELD_MISSING' } }],
        usage: { total_tokens: 15 },
      }),
    )
  })
  const env = {
    MODEL_BASE_URL: await listen(fake, t),
    MODEL_NAME: 'model-a',
    CHALLENGER_MODEL: 'model-b',
  }
  const analysis = await investigateWithModel(env, 'model', data, {})
  assert.equal(analysis.projected, 179)
  assert.equal(analysis.citesSignal, true)
  assert.doesNotMatch(requests[0].messages[1].content, /A-\d+|OP-\d+|cents/)
  const result = await compareModels(env)
  assert.equal(result[0].correct, 1)
  assert.equal(requests.length, 13)
  assert.equal(requests.at(-1).model, 'model-b')
})
test('control interface requires local session and blocks cross-origin writes', async (t) => {
  const control = runtime({ OUTCOMEOPS_DB: ':memory:' })
  t.after(() => control.close())
  const url = await listen(server(control), t)
  const page = await (await fetch(url)).text()
  assert.ok(page.includes(control.key))
  const post = (body, origin = url, key = control.key) =>
    fetch(url + '/api/control', {
      method: 'POST',
      headers: {
        origin,
        'Content-Type': 'application/json',
        'X-OutcomeOps-Session': key,
      },
      body: JSON.stringify(body),
    })
  assert.equal((await post({ action: 'status' }, url, 'bad')).status, 403)
  assert.equal(
    (await post({ action: 'status' }, 'https://other.example')).status,
    403,
  )
  assert.equal((await post({ action: 'ingest', events: [event] })).status, 200)
  await control.poll()
  assert.equal(
    (await (await post({ action: 'status' })).json()).status.assessment.metrics
      .verified,
    1,
  )
  assert.equal((await post({ action: 'propose' })).status, 400)
  assert.equal(
    (await post({ action: 'admission', workflow: 'Transfer' })).status,
    403,
  )
})
test('recovery rules preserve pending, verified and policy-protected cases across 72,000 operations', () => {
  const cases = benchmark()
  assert.equal(
    cases.reduce((n, x) => n + x.n, 0),
    72000,
  )
  for (const r of cases) {
    assert.equal(r.regressions + r.protectedChanges, 0)
    assert.equal(r.matched, r.labeled)
  }
})
