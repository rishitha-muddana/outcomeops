import test from 'node:test'
import assert from 'node:assert/strict'
import { sample, scenarios } from '../docs/lib/sample.js'
import {
  policy,
  verdict,
  verify,
  metrics,
  diagnose,
  investigate,
  fixes,
  replay,
  lowerBound,
  readiness,
} from '../docs/lib/engine.js'

const snapshot = sample(),
  rows = verify(snapshot)
const run = { ...rows[0], minute: 100, workflow: 'Transfer' }
const entry = {
  minute: 101,
  account: run.account,
  cents: run.cents,
  ref: 'T',
  status: 'posted',
  id: run.id,
}
const single = () => ({
  schema: 1,
  date: '2026-01-01',
  runs: [{ ...run }],
  ledger: [{ ...entry }],
  signals: [],
})

test('baseline is stable and balances to the input population', () => {
  const m = metrics(rows)
  assert.equal(m.n, 2400)
  assert.equal(m.ok, 2376)
  assert.equal(m.verified, 2092)
  assert.equal(m.hidden, 282)
  assert.equal(m.pending, 2)
  assert.equal(m.errors + m.verified + m.pending, m.n)
  assert.equal(investigate(rows)[0].count, 179)
})
for (const scenario of Object.keys(scenarios)) {
  test(scenario + ' reconciles even when records arrive out of order', () => {
    const s = sample(scenario)
    const stats = metrics(verify(s))
    s.runs.reverse()
    s.ledger.reverse()
    s.signals.reverse()
    assert.deepEqual(metrics(verify(s)), stats)
    assert.equal(
      investigate(verify(s)).reduce((a, b) => a + b.count, 0),
      stats.errors,
    )
  })
}
test('all source types are checked for referential integrity', () => {
  for (const alter of [
    (s) => s.runs.push(run),
    (s) => s.ledger.push(entry),
    (s) => (s.ledger[0].id = 'orphan'),
    (s) => (s.date = '2026-02-29'),
    (s) => (s.runs[0].cents = -1),
    (s) => (s.runs[0].version = '<img>'),
    (s) =>
      s.signals.push({
        id: run.id,
        source: 'Kafka',
        minute: 101,
        code: 'TIMEOUT',
      }),
    (s) => (s.ledger[0].minute = 99),
  ]) {
    const s = single()
    alter(s)
    assert.throws(() => verify(s))
  }
})
test('never substitute API state for ledger evidence', () => {
  assert.equal(
    verdict({ ...run, accepted: false, agentOk: false }, [entry], 30),
    'Verified',
  )
  assert.equal(verdict(run, [], 30), 'Missing')
  assert.equal(verdict(run, [{ ...entry, status: 'rejected' }], 30), 'Rejected')
})
test('one operation can have a duplicate posting or conflict', () => {
  assert.equal(verdict(run, [entry, { ...entry, ref: 'B' }], 30), 'Duplicate')
  assert.equal(
    verdict(run, [entry, { ...entry, status: 'pending' }], 30),
    'Conflict',
  )
  for (const e of [
    { ...entry, account: 'other' },
    { ...entry, cents: 14 },
  ])
    assert.equal(verdict(run, [e], 30), 'Mismatch')
})
test('outstanding records are overdue at the grace boundary', () => {
  const late = { ...run, minute: 1409 }
  assert.equal(verdict(late, [], 31), 'Pending')
  assert.equal(verdict(late, [], 30), 'Missing')
  assert.equal(verdict(late, [{ ...entry, status: 'pending' }], 30), 'Overdue')
})
test('contradictory evidence must not be optimized away', () => {
  const r = rows.find((x) => diagnose(x) === 'FIELD_MISSING')
  const conflict = { ...r, signals: [...r.signals, { code: 'POLICY_DECLINE' }] }
  assert.equal(diagnose(conflict), 'UNKNOWN')
  assert.deepEqual(replay([conflict], Object.keys(fixes)), [conflict])
})
test('replay is isolated, deterministic and leaves the original untouched', () => {
  const copy = structuredClone(rows)
  const estimate = replay(rows, ['FIELD_MISSING'])
  assert.deepEqual(rows, copy)
  assert.equal(metrics(estimate).verified, 2271)
  assert.deepEqual(replay(rows, [], 100), rows)
  assert.deepEqual(replay(rows, Object.keys(fixes), 0), rows)
  assert.deepEqual(
    replay(rows, ['FIELD_MISSING'], 30),
    replay(rows, ['FIELD_MISSING'], 30),
  )
  assert.throws(() => replay(rows, ['bad']))
  assert.throws(() => replay(rows, [], 101))
})
test('each fix is exercised by at least one workload', () => {
  for (const change of Object.keys(fixes)) {
    const rs = change === 'OOM_KILLED' ? verify(sample('memory')) : rows
    const updated = replay(rs, [change])
    assert.ok(metrics(updated).verified > metrics(rs).verified)
    assert.equal(metrics(updated).pending, metrics(rs).pending)
  }
})
test('cost includes tokens, API attempts and review charges', () => {
  const result = metrics(
    [{ ...run, attempts: 2, tokens: 1000, status: 'Missing' }],
    { perMillion: 4, request: 0.003, review: 2 },
  )
  assert.equal(result.cost, 2.01)
  assert.equal(result.unit, null)
  assert.equal(metrics(rows, { perMillion: 0, review: 0, request: 0 }).cost, 0)
})
test('invalid settings are rejected', () => {
  for (const s of [
    { minSamples: 0 },
    { grace: -1 },
    { threshold: 101 },
    { review: NaN },
    { typo: true },
  ])
    assert.throws(() => policy(s))
})
test('limits for sparse data and sensitive operations', () => {
  assert.equal(lowerBound(0, 0), 0)
  assert.ok(lowerBound(100, 100) < 0.97)
  assert.equal(readiness([run])[0].mode, 'Observe')
  const ideal = Array(500).fill({ ...run, status: 'Verified' })
  assert.equal(readiness(ideal)[0].mode, 'Approval')
  assert.equal(
    readiness([...ideal, { ...run, status: 'Duplicate' }])[0].mode,
    'Hold',
  )
  assert.equal(readiness(rows)[2].mode, 'Candidate')
})
