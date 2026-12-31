import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rulebook } from '../docs/lib/rules.js'
import { shippingRules } from '../docs/lib/shipping.js'
import { sample, labeled } from '../docs/lib/sample.js'
import {
  verify,
  metrics,
  readiness,
  replay,
  diagnose,
  unreported,
  discrepancy,
  report,
} from '../docs/lib/engine.js'
import { disturb, evaluate, score } from '../docs/lib/evaluation.js'
import { store } from '../runtime/store.js'
import { runtime, admission } from '../runtime/control.js'

const parcel = {
  id: 'SH-1',
  minute: 100,
  workflow: 'Shipment',
  version: 'v1',
  destination: 'W-7',
  parcels: 2,
  agentOk: true,
  accepted: true,
  attempts: 1,
  tokens: 10,
}
const scan = {
  id: 'SH-1',
  ref: 'LB-1',
  minute: 160,
  destination: 'W-7',
  parcels: 2,
  status: 'picked_up',
}
const shipment = (run = {}, entry = {}, extra = {}) => ({
  schema: 1,
  date: '2026-01-01',
  rules: shippingRules,
  runs: [{ ...parcel, ...run }],
  ledger: entry ? [{ ...scan, ...entry }] : [],
  signals: [],
  ...extra,
})
const status = (s) => verify(s)[0].status

test('money that moved after a reported failure is flagged and blocks autonomy', () => {
  const data = sample()
  const run = { ...data.runs[1], agentOk: false, accepted: false }
  const paid = {
    ...data,
    runs: [run],
    ledger: [{ ...data.ledger[1], id: run.id, minute: run.minute }].map(
      (e) => ({
        ...e,
        account: run.account,
        cents: run.cents,
        status: 'posted',
      }),
    ),
    signals: [],
  }
  const rows = verify(paid),
    m = metrics(rows)
  assert.equal(rows[0].status, 'Verified')
  assert.equal(unreported(rows[0]), true)
  assert.equal(discrepancy(rows[0]), false)
  assert.deepEqual([m.verified, m.unreported, m.hidden, m.errors], [1, 1, 0, 0])
  assert.equal(m.reviews, 1.5)
  const decision = readiness(rows, { minSamples: 1, threshold: 0 })
  assert.equal(decision.find((d) => d.name === run.workflow).mode, 'Hold')
  // No record means nothing moved, so an honest failure report raises no alarm.
  assert.equal(unreported(verify({ ...paid, ledger: [] })[0]), false)
})
test('the lost response scenario separates both directions', () => {
  const m = metrics(verify(sample('lost')))
  assert.deepEqual(
    [m.n, m.verified, m.unreported, m.hidden],
    [2400, 2271, 179, 103],
  )
  assert.ok(m.verified > m.ok)
})
test('a different business can define its own proof', () => {
  assert.equal(status(shipment()), 'Verified')
  assert.equal(status(shipment({}, { status: 'label_created' })), 'Overdue')
  assert.equal(status(shipment({}, { status: 'cancelled' })), 'Rejected')
  assert.equal(status(shipment({}, { parcels: 1 })), 'Mismatch')
  assert.equal(status(shipment({}, { destination: 'W-8' })), 'Mismatch')
  assert.equal(status(shipment({}, null)), 'Missing')
  // The 240 minute rule wins over the shared 30 minute setting.
  const open = { status: 'label_created', minute: 100 }
  assert.equal(status(shipment({}, open, { asOf: 339 })), 'Pending')
  assert.equal(status(shipment({}, open, { asOf: 340 })), 'Overdue')
  // Banking states and fields mean nothing here.
  assert.throws(() => verify(shipment({}, { status: 'posted' })))
  assert.throws(() => verify(shipment({ parcels: undefined })))
  assert.throws(() => verify({ ...shipment(), rules: undefined }))
})
test('custom repairs follow their own fields and keep protected cases', () => {
  const rows = verify(sample('shipping'))
  const after = replay(rows, ['ADDRESS_INVALID', 'PARCEL_COUNT'])
  assert.ok(metrics(after).verified > metrics(rows).verified)
  rows.forEach((r, i) => {
    if (diagnose(r) === 'CUSTOMER_CANCELLED') assert.equal(after[i], r)
  })
  assert.throws(() => replay(rows, ['CUSTOMER_CANCELLED']))
  assert.deepEqual(
    readiness(rows).map((d) => d.name),
    ['Shipment', 'Tracking'],
  )
})
test('unsafe or ambiguous rules are refused', () => {
  const { Shipment } = shippingRules.workflows
  const { PICKUP_MISSED } = shippingRules.signals
  const workflow = (change, name = 'Shipment') => ({
    workflows: { [name]: { ...Shipment, ...change } },
  })
  const signal = (change, code = 'PICKUP_MISSED') => ({
    signals: { [code]: { ...PICKUP_MISSED, ...change } },
  })
  for (const bad of [
    null,
    [],
    { typo: {} },
    workflow({ done: [] }),
    workflow({ failed: ['picked_up'] }),
    workflow({ match: {} }),
    workflow({ match: { status: 'id' } }),
    workflow({ match: { parcels: 'number' } }),
    workflow({ grace: -1 }),
    workflow({ surprise: true }),
    workflow({ record: '<img src=x>' }),
    workflow({}, 'a"b'),
    workflow({ approval: false }, 'Transfer'),
    signal({ outcomes: ['Verified'] }),
    signal({ title: 'a & b' }),
    signal({}, 'POLICY_DECLINE'),
    signal({
      repair: { kind: 'complete', name: 'x', note: 'y', fields: ['z'] },
    }),
    signal({ protected: true }),
  ])
    assert.throws(() => rulebook(bad), undefined, JSON.stringify(bad))
  assert.equal(
    rulebook(workflow({ approval: undefined })).workflows.Shipment.approval,
    true,
  )
})
test('the example file matches the built-in shipping scenario', () => {
  const file = new URL('../examples/shipping-rules.json', import.meta.url)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), shippingRules)
})
test('the server takes rules from its operator, never from an event', (t) => {
  const event = {
    date: '2024-02-01',
    revision: 1,
    run: parcel,
    ledger: [scan],
    signals: [],
  }
  const plain = store(':memory:')
  t.after(() => plain.close())
  assert.throws(() => plain.ingest([{ ...event, rules: shippingRules }]))
  const db = store(':memory:', shippingRules)
  t.after(() => db.close())
  assert.equal(db.ingest([event]).changed, 1)
  assert.equal(db.monitor().metrics.verified, 1)
  assert.deepEqual(db.snapshot(event.date).rules, shippingRules)
})
test('the local server loads a rules file and gates each workflow by it', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rules-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'rules.json')
  writeFileSync(file, JSON.stringify(shippingRules))
  const control = runtime({ OUTCOMEOPS_DB: ':memory:', OUTCOMEOPS_RULES: file })
  t.after(() => control.close())
  const { changed } = await control.dispatch({
    action: 'ingest',
    events: [
      {
        date: '2024-02-01',
        revision: 1,
        run: { ...parcel, agentOk: false },
        ledger: [scan],
        signals: [],
      },
    ],
  })
  assert.equal(changed, 1)
  await control.poll()
  const { status } = await control.dispatch({ action: 'status' })
  assert.match(status.warnings.join(), /1 completed after a reported failure/)
  const day = sample('shipping')
  const at = new Date(day.date + 'T23:59:00Z')
  assert.equal(admission(day, 'Tracking', at).allowed, true)
  assert.equal(admission(day, 'Shipment', at).allowed, false)
  writeFileSync(file, '{"workflows":{"Transfer":{}}}')
  assert.throws(() =>
    runtime({ OUTCOMEOPS_DB: ':memory:', OUTCOMEOPS_RULES: file }),
  )
})

test('messy evidence lowers the scores and leaves the source untouched', () => {
  const day = labeled('release', 11)
  const before = structuredClone(day)
  const worse = disturb(day, 'heavy', 11)
  assert.deepEqual(day, before)
  assert.deepEqual(disturb(day, 'heavy', 11), worse)
  assert.deepEqual(disturb(day, 'clean', 11).data, day.data)
  assert.throws(() => disturb(day, 'extreme'))
  const levels = evaluate({}, [11, 29])
  assert.equal(levels[0].hidden.caught, 1)
  assert.equal(levels[0].hidden.falseAlarms, 0)
  for (let i = 1; i < levels.length; i++) {
    assert.ok(levels[i].hidden.caught < levels[i - 1].hidden.caught)
    assert.ok(levels[i].hidden.precision < levels[i - 1].hidden.precision)
    assert.ok(levels[i].cause.correctRate < levels[i - 1].cause.correctRate)
  }
  // Under damage the checks should ask for help far more often than they guess wrong.
  assert.ok(levels.at(-1).cause.abstained > 5 * levels.at(-1).cause.wrong)
  assert.ok(levels.at(-1).hidden.caught > 10 * levels.at(-1).receipt.caught)
})
test('the score depends on the answer key and not on the engine verdict', () => {
  const day = labeled('release', 11)
  const lied = new Map(
    [...day.truth].map(([id]) => [id, { done: true, cause: '' }]),
  )
  const result = score({ data: day.data, truth: lied })
  assert.equal(result.hidden.found, 0)
  assert.equal(result.hidden.falseAlarms, report(day.data).metrics.hidden)
})
