import { validate, workflows } from './contract.js'

export const defaults = Object.freeze({
  grace: 30,
  perMillion: 4,
  request: 0.002,
  review: 1.5,
  minSamples: 200,
  threshold: 97,
})
export function policy(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Expected a settings object')
  const ranges = {
    grace: [0, 1440],
    perMillion: [0, 10000],
    request: [0, 1000],
    review: [0, 10000],
    minSamples: [1, 10000],
    threshold: [0, 100],
  }
  for (const [k, n] of Object.entries(input)) {
    if (
      !Object.hasOwn(ranges, k) ||
      !Number.isFinite(n) ||
      n < ranges[k][0] ||
      n > ranges[k][1] ||
      (['grace', 'minSamples'].includes(k) && !Number.isInteger(n))
    )
      throw Error('Invalid setting: ' + k)
  }
  return { ...defaults, ...input }
}
export function group(rows, key) {
  const groups = new Map()
  for (const r of rows) {
    const k = key(r)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(r)
  }
  return groups
}

// Default to 23:59 UTC for closed snapshots. Do not count unresolved operations as verified.
export function verdict(run, entries, grace, asOf = 1439) {
  const posted = entries.filter((e) => e.status === 'posted')
  if (posted.length > 1) return 'Duplicate'
  if (posted.some((e) => e.account !== run.account || e.cents !== run.cents))
    return 'Mismatch'
  if (posted.length && entries.length > 1) return 'Conflict'
  if (posted.length) return 'Verified'
  if (entries.some((e) => e.status === 'pending') || !entries.length) {
    if (asOf - run.minute < grace) return 'Pending'
    return entries.length ? 'Overdue' : 'Missing'
  }
  return 'Rejected'
}
export function verify(snapshot, settings = {}) {
  const { grace } = policy(settings)
  const { runs, ledger, signals } = validate(snapshot)
  const books = group(ledger, (x) => x.id),
    logs = group(signals, (x) => x.id)
  return runs
    .map((run) => {
      const entries = books.get(run.id) || []
      return {
        ...run,
        entries,
        signals: logs.get(run.id) || [],
        status: verdict(run, entries, grace, snapshot.asOf),
      }
    })
    .sort((a, b) => a.minute - b.minute)
}
export const failed = (r) => !['Verified', 'Pending'].includes(r.status)
export const discrepancy = (r) => failed(r) && r.agentOk
export const sum = (rows, fn) => rows.reduce((n, r) => n + fn(r), 0)
export function metrics(rows, settings = {}) {
  const p = policy(settings)
  const n = rows.length,
    ok = sum(rows, (r) => +r.agentOk),
    accepted = sum(rows, (r) => +r.accepted)
  const verified = sum(rows, (r) => +(r.status === 'Verified')),
    pending = sum(rows, (r) => +(r.status === 'Pending'))
  const errors = n - verified - pending
  const inference = sum(
      rows,
      (r) => r.providerUsd ?? (r.tokens * p.perMillion) / 1e6,
    ),
    tools = sum(rows, (r) => r.attempts) * p.request
  const reviews = errors * p.review,
    cost = inference + tools + reviews
  return {
    n,
    ok,
    accepted,
    verified,
    pending,
    errors,
    hidden: sum(rows, (r) => +discrepancy(r)),
    inference,
    tools,
    reviews,
    cost,
    unit: verified ? cost / verified : null,
  }
}

export const causes = {
  FIELD_MISSING: [
    'Missing account field',
    'The adapter omitted a required destination field. Check the mapping against the ledger schema.',
    ['Rejected'],
  ],
  LAG_HIGH: [
    'Consumer backlog',
    'Kafka lag coincides with outstanding writes. Check partition lag and drain the queue before retrying.',
    ['Overdue', 'Pending', 'Missing'],
  ],
  OOM_KILLED: [
    'Pod memory pressure',
    'Kubernetes recorded a memory termination. Inspect the worker limit and confirm the write state before recovery.',
    ['Missing', 'Pending'],
  ],
  RETRY_NO_KEY: [
    'Unprotected retry',
    'The adapter retried without a stable key. Reconcile both postings and enforce a unique operation ID.',
    ['Duplicate'],
  ],
  MAPPING_ERROR: [
    'Amount conversion',
    'The ledger amount differs from the request. Check the amount mapping and currency units.',
    ['Mismatch'],
  ],
  TIMEOUT: [
    'Gateway timeout',
    'The gateway did not receive a timely response. Confirm the operation by ID before any retry.',
    ['Missing', 'Pending'],
  ],
  UNAVAILABLE: [
    'Gateway unavailable',
    'The agent call failed upstream. Check the gateway health and connection pool.',
    ['Missing', 'Pending'],
  ],
  POLICY_DECLINE: [
    'Policy decline',
    'The ledger denied this request. Preserve the decision and route the case for review.',
    ['Rejected'],
  ],
  UNKNOWN: [
    'Needs investigation',
    'No unique matching signal. Compare the instruction with the authoritative record and request more evidence.',
    [],
  ],
}
export function diagnose(row) {
  if (row.status === 'Verified') return 'OK'
  const matched = new Set(
    row.signals
      .filter((s) => causes[s.code][2].includes(row.status))
      .map((s) => s.code),
  )
  return matched.size === 1 ? [...matched][0] : 'UNKNOWN'
}
export function investigate(rows) {
  return [...group(rows.filter(failed), diagnose)]
    .map(([key, items]) => ({
      key,
      count: items.length,
      example: items.at(-1).id,
      versions: [...group(items, (r) => r.version)].map(([name, list]) => ({
        name,
        count: list.length,
      })),
    }))
    .sort((a, b) => b.count - a.count)
}
export const fixes = {
  FIELD_MISSING: [
    'Validate destination',
    'Mapping regression',
    'Pass the original destination to the adapter.',
  ],
  RETRY_NO_KEY: [
    'Deduplicate retries',
    'Missing idempotency key',
    'Keep the first matching posting for each operation.',
  ],
  LAG_HIGH: [
    'Drain consumer backlog',
    'Queue delay',
    'Assume an overdue write settles before cutoff.',
  ],
  OOM_KILLED: [
    'Restore worker capacity',
    'Memory termination',
    'Assume a replacement worker completes the write.',
  ],
  MAPPING_ERROR: [
    'Preserve integer cents',
    'Amount mismatch',
    'Use requested cents without conversion.',
  ],
}
// Pure simulation. Pending cases, declines, conflicting evidence and unrelated failures stay untouched.
export function replay(rows, selected, coverage = 100) {
  if (
    !Array.isArray(selected) ||
    selected.some((s) => !Object.hasOwn(fixes, s)) ||
    !Number.isFinite(coverage) ||
    coverage < 0 ||
    coverage > 100
  )
    throw Error('Invalid replay settings')
  const keys = new Set(selected)
  return rows.map((r) => {
    if (
      !failed(r) ||
      !keys.size ||
      r.signals.some((s) => s.code === 'POLICY_DECLINE')
    )
      return r
    const cause = diagnose(r)
    if (!keys.has(cause)) return r
    let hash = 0
    for (const ch of r.id) hash = (Math.imul(31, hash) + ch.charCodeAt(0)) >>> 0
    if (hash % 100 >= coverage) return r
    let entries
    if (cause === 'RETRY_NO_KEY')
      entries = r.entries.filter((e) => e.status === 'posted').slice(0, 1)
    else if (cause === 'MAPPING_ERROR')
      entries = r.entries.map((e) => ({ ...e, cents: r.cents }))
    else {
      if (!r.accepted || r.entries.length > 1) return r
      entries = [
        {
          id: r.id,
          ref: 'SIM-' + r.id,
          cents: r.cents,
          account: r.account,
          minute: 1439,
          status: 'posted',
        },
      ]
    }
    return { ...r, entries, status: verdict(r, entries, 0), simulated: true }
  })
}

// Lower end of a two-sided 95% Wilson interval. Evidence never grants access.
export function lowerBound(hits, n) {
  if (!n) return 0
  const z = 1.96,
    p = hits / n
  return Math.max(
    0,
    (p +
      (z * z) / (2 * n) -
      z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) /
      (1 + (z * z) / n),
  )
}
export function readiness(rows, settings = {}) {
  const p = policy(settings)
  return workflows.map((name) => {
    const subset = rows.filter((r) => r.workflow === name)
    const m = metrics(subset, p),
      lower = lowerBound(m.verified, m.n)
    const critical = subset.some((r) =>
      ['Duplicate', 'Mismatch', 'Conflict'].includes(r.status),
    )
    let mode = 'Candidate',
      reason = 'Meets the quality threshold for a supervised trial.'
    if (critical) {
      mode = 'Hold'
      reason = 'A duplicate, conflicting record or mismatch requires review.'
    } else if (m.n < p.minSamples) {
      mode = 'Observe'
      reason = 'Collect more examples before evaluation.'
    } else if (lower * 100 < p.threshold) {
      mode = 'Hold'
      reason = 'The conservative success estimate is below target.'
    } else if (name !== 'Statement') {
      mode = 'Approval'
      reason = 'Money movement always requires human approval.'
    }
    return { name, ...m, lower, mode, reason, critical }
  })
}
export function report(snapshot, settings = {}) {
  const rows = verify(snapshot, settings)
  return {
    date: snapshot.date,
    policy: policy(settings),
    metrics: metrics(rows, settings),
    findings: investigate(rows),
    readiness: readiness(rows, settings),
  }
}
