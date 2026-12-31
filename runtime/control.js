import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { store, utcDay } from './store.js'
import { startKafka, syncPostgres } from './ingest.js'
import { cluster, proposeScale, decide, healthy } from './cluster.js'
import { investigateWithModel, compareModels, billing } from './agent.js'
import { readiness, verify, policy, investigate } from '../docs/lib/engine.js'

export function admission(data, workflow, now = new Date()) {
  if (!data || data.date !== now.toISOString().slice(0, 10))
    return { allowed: false, reason: 'No current evidence' }
  const current = Math.floor((now.getTime() % 86400000) / 60000)
  if (
    current -
      Math.max(
        ...data.runs
          .filter((r) => r.workflow === workflow)
          .map((r) => r.minute),
      ) >
    15
  )
    return { allowed: false, reason: 'Stale workflow evidence' }
  const evaluation = readiness(verify(data)).find((r) => r.name === workflow)
  return {
    // Candidate already excludes every workflow whose rule requires approval.
    allowed: evaluation?.mode === 'Candidate',
    reason: evaluation?.reason ?? 'Unknown workflow',
  }
}

export function runtime(env = process.env) {
  const rules = env.OUTCOMEOPS_RULES
    ? JSON.parse(readFileSync(env.OUTCOMEOPS_RULES, 'utf8'))
    : undefined
  const db = store(env.OUTCOMEOPS_DB, rules),
    key = randomUUID()
  const kube = env.KUBE_URL ? cluster(env) : null
  const flags = {
    model: !!(env.MODEL_BASE_URL && env.MODEL_NAME),
    benchmark: !!(
      env.MODEL_BASE_URL &&
      env.MODEL_NAME &&
      env.CHALLENGER_MODEL &&
      env.MODEL_NAME !== env.CHALLENGER_MODEL
    ),
    trueforge: !!(
      env.TRUEFORGE_BASE_URL &&
      (env.TRUEFORGE_AGENT || env.TRUEFORGE_MODEL)
    ),
    scale: !!kube?.enabled,
    billing: !!(env.BILLING_ADMIN_KEY && env.BILLING_PROJECT),
  }
  const status = {
    kafka: env.KAFKA_BROKERS ? 'Connecting' : 'Off',
    postgres: 'Off',
    kubernetes: 'Off',
    billing: 'Off',
  }
  let kafka,
    closed = false,
    busy = false,
    lastBill = 0,
    timer
  async function poll() {
    if (closed || busy) return
    busy = true
    try {
      const jobs = []
      if (kube)
        jobs.push(
          kube
            .read()
            .then((d) => {
              status.deployment = d
              status.kubernetes = healthy(d) ? 'Ready' : 'Degraded'
            })
            .catch(() => {
              status.kubernetes = 'Unavailable'
              delete status.deployment
            }),
        )
      if (env.LEDGER_DATABASE_URL)
        jobs.push(
          syncPostgres(db, env)
            .then(() => {
              status.postgres = 'Synced'
            })
            .catch(() => {
              status.postgres = 'Sync failed'
            }),
        )
      if (kafka)
        jobs.push(
          kafka
            .lag()
            .then((n) => {
              status.lag = n
            })
            .catch(() => {
              status.lag = null
            }),
        )
      if (flags.billing && Date.now() - lastBill >= 300000) {
        lastBill = Date.now()
        jobs.push(
          billing(env, utcDay())
            .then((b) => {
              status.bill = b
              status.billing = 'Synced'
              db.log('billing', b)
            })
            .catch(() => {
              status.billing = 'Unavailable'
              delete status.bill
            }),
        )
      }
      await Promise.all(jobs)
      status.assessment = db.monitor()
      status.checked = new Date().toISOString()
      const warnings = []
      if (['Unavailable', 'Degraded'].includes(status.kubernetes))
        warnings.push('Deployment ' + status.kubernetes.toLowerCase())
      if (status.lag > 100) warnings.push('Collector lag above 100')
      if (status.postgres === 'Sync failed') warnings.push('Ledger sync failed')
      if (['Invalid event', 'Disconnected'].includes(status.kafka))
        warnings.push('Kafka ' + status.kafka.toLowerCase())
      if (status.assessment?.metrics.hidden)
        warnings.push(status.assessment.metrics.hidden + ' hidden failures')
      if (status.assessment?.metrics.unreported)
        warnings.push(
          status.assessment.metrics.unreported +
            ' completed after a reported failure. Do not retry them',
        )
      if ((status.warnings || []).join() !== warnings.join())
        db.log('monitor', { warnings })
      status.warnings = warnings
      // At most one optional advisory per new leading incident and 15-minute window.
      const selected = env.AUTO_DIAGNOSE
      if (
        ['model', 'trueforge'].includes(selected) &&
        flags[selected] &&
        status.assessment?.date === utcDay() &&
        status.assessment.metrics.hidden &&
        !running
      ) {
        const data = db.snapshot(utcDay())
        const lead = investigate(verify(data))[0]
        const last = db.history('auto request')[0]
        if (
          lead &&
          (!last ||
            (Date.now() - Date.parse(last.at) >= 900000 &&
              (last.value.date !== data.date ||
                last.value.key !== lead.key ||
                last.value.count !== lead.count)))
        ) {
          db.log('auto request', {
            date: data.date,
            key: lead.key,
            count: lead.count,
          })
          dispatch({
            action: 'diagnose',
            snapshot: data,
            provider: selected,
            useTelemetry: true,
          }).catch(() => db.log('auto diagnosis failed', { key: lead.key }))
        }
      }
    } finally {
      busy = false
    }
  }
  let starting
  function start() {
    if (env.KAFKA_BROKERS)
      starting = startKafka(db, env, status)
        .then((feed) => {
          kafka = feed
        })
        .catch(() => {
          status.kafka = 'Disconnected'
        })
    const tick = () =>
      poll().catch(() => {
        status.warnings = ['Monitoring cycle failed']
      })
    tick()
    timer = setInterval(tick, 10000)
    timer.unref()
  }
  const view = () => ({
    flags,
    status,
    dates: db.dates(),
    history: db.history(),
    plans: db.plans(),
    saved: db.history('snapshot').map((h) => h.value),
  })
  let running = false
  async function dispatch(body) {
    const { action, snapshot, settings = {}, provider } = body
    switch (action) {
      case 'status':
        return view()
      case 'ingest':
        return db.ingest(body.events)
      case 'open':
        return { snapshot: db.snapshot(body.date), settings: policy() }
      case 'save':
        return db.save(snapshot, settings, 'Workspace')
      case 'restore':
        return db.restore(body.id)
      case 'admission': {
        const outcome = admission(db.snapshot(utcDay()), body.workflow)
        if (
          (env.LEDGER_DATABASE_URL && status.postgres !== 'Synced') ||
          (env.KAFKA_BROKERS &&
            (status.kafka !== 'Consuming' || status.lag !== 0)) ||
          !status.checked ||
          Date.now() - Date.parse(status.checked) > 30000
        )
          return { allowed: false, reason: 'Feed health unconfirmed' }
        return outcome
      }
      case 'propose':
        return proposeScale(db, kube)
      case 'decide':
        return { state: await decide(db, kube, body.id, body.confirmation) }
      case 'diagnose':
      case 'benchmark': {
        if (running) throw Error('An evaluation is running')
        running = true
        try {
          if (action === 'benchmark') {
            if (!flags.benchmark) throw Error('Two providers required')
            const results = await compareModels(env)
            db.log('benchmark', { results })
            return { results }
          }
          if (!['model', 'trueforge'].includes(provider) || !flags[provider])
            throw Error('Not configured')
          const result = await investigateWithModel(
            env,
            provider,
            snapshot,
            settings,
            body.useTelemetry === true ? status : {},
            db.history('diagnosis'),
          )
          db.log('diagnosis', { ...result, date: snapshot.date })
          return result
        } finally {
          running = false
        }
      }
      default:
        throw Error('Unknown operation')
    }
  }
  async function close() {
    closed = true
    clearInterval(timer)
    await starting
    await kafka?.stop()
    while (busy || running) await new Promise((r) => setTimeout(r, 50))
    db.close()
  }
  return { key, dispatch, start, close, poll }
}
