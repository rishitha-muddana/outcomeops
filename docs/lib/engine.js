import { validate, workflows } from './contract.js'
import { rulebook, repairs } from './rules.js'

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

const builtin = rulebook()
const bookOf = (row) => row?.book ?? builtin
export const ruleOf = (row) => bookOf(row).workflows[row.workflow]

// Default to 23:59 UTC for closed snapshots. Do not count unresolved operations as verified.
export function verdict(run, entries, grace, asOf = 1439) {
  const { done, waiting, match } = ruleOf(run)
  const proof = entries.filter((e) => done.includes(e.status))
  if (proof.length > 1) return 'Duplicate'
  if (proof.some((e) => Object.keys(match).some((k) => e[k] !== run[k])))
    return 'Mismatch'
  if (proof.length && entries.length > 1) return 'Conflict'
  if (proof.length) return 'Verified'
  if (entries.some((e) => waiting.includes(e.status)) || !entries.length) {
    if (asOf - run.minute < grace) return 'Pending'
    return entries.length ? 'Overdue' : 'Missing'
  }
  return 'Rejected'
}
export function verify(snapshot, settings = {}) {
  const { grace } = policy(settings)
  const book = rulebook(snapshot?.rules)
  const { runs, ledger, signals } = validate(snapshot, book)
  const books = group(ledger, (x) => x.id),
    logs = group(signals, (x) => x.id)
  return runs
    .map((source) => {
      const run = { ...source, book }
      const entries = books.get(run.id) || []
      return {
        ...run,
        entries,
        signals: logs.get(run.id) || [],
        // A workflow's own waiting time wins over the shared setting.
        status: verdict(
          run,
          entries,
          ruleOf(run).grace ?? grace,
          snapshot.asOf,
        ),
      }
    })
    .sort((a, b) => a.minute - b.minute || (a.id < b.id ? -1 : 1))
}
export const failed = (r) => !['Verified', 'Pending'].includes(r.status)
export const discrepancy = (r) => failed(r) && r.agentOk
// The reverse gap. The agent reported failure, yet the record shows the work was done.
// A retry could repeat it, so these need attention even when the outcome is verified.
export const unreported = (r) =>
  !r.agentOk &&
  ['Verified', 'Duplicate', 'Mismatch', 'Conflict'].includes(r.status)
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
  const reviews = sum(rows, (r) => +(failed(r) || unreported(r))) * p.review,
    cost = inference + tools + reviews
  return {
    n,
    ok,
    accepted,
    verified,
    pending,
    errors,
    hidden: sum(rows, (r) => +discrepancy(r)),
    unreported: sum(rows, (r) => +unreported(r)),
    inference,
    tools,
    reviews,
    cost,
    unit: verified ? cost / verified : null,
  }
}

export function diagnose(row) {
  if (row.status === 'Verified') return 'OK'
  const catalog = bookOf(row).signals
  const matched = new Set(
    row.signals
      .filter((s) => catalog[s.code].outcomes.includes(row.status))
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
// Built-in repairs. Custom signals can add more through the rulebook.
export const fixes = Object.fromEntries(
  repairs(builtin).map((code) => [code, builtin.signals[code].repair]),
)
// Pure simulation. Pending cases, declines, conflicting evidence and unrelated failures stay untouched.
export function replay(rows, selected, coverage = 100) {
  const catalog = bookOf(rows[0]).signals
  if (
    !Array.isArray(selected) ||
    selected.some((s) => !Object.hasOwn(catalog, s) || !catalog[s].repair) ||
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
      r.signals.some((s) => catalog[s.code].protected)
    )
      return r
    const cause = diagnose(r)
    if (!keys.has(cause)) return r
    let hash = 0
    for (const ch of r.id) hash = (Math.imul(31, hash) + ch.charCodeAt(0)) >>> 0
    if (hash % 100 >= coverage) return r
    const { done, match } = ruleOf(r)
    const { kind, fields } = catalog[cause].repair
    const requested = (keys) => Object.fromEntries(keys.map((k) => [k, r[k]]))
    let entries
    if (kind === 'dedupe')
      entries = r.entries.filter((e) => done.includes(e.status)).slice(0, 1)
    else if (kind === 'correct')
      entries = r.entries.map((e) => ({ ...e, ...requested(fields) }))
    else {
      if (!r.accepted || r.entries.length > 1) return r
      entries = [
        {
          id: r.id,
          ref: 'SIM-' + r.id,
          ...requested(Object.keys(match)),
          minute: 1439,
          status: done[0],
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
  const book = bookOf(rows[0])
  // Show every banking workflow by default, or only the relevant ones with custom rules.
  const names = book.custom.length
    ? new Set([...book.custom, ...rows.map((r) => r.workflow)])
    : workflows
  return [...names].map((name) => {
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
    } else if (m.unreported) {
      mode = 'Hold'
      reason =
        'The agent reported failure on completed work. A retry could repeat it.'
    } else if (m.n < p.minSamples) {
      mode = 'Observe'
      reason = 'Collect more examples before evaluation.'
    } else if (lower * 100 < p.threshold) {
      mode = 'Hold'
      reason = 'The conservative success estimate is below target.'
    } else if (book.workflows[name].approval) {
      mode = 'Approval'
      reason = book.custom.includes(name)
        ? 'This workflow is set to require human approval.'
        : 'Money movement always requires human approval.'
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
