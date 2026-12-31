// Public data contract. USD amounts use integer cents, times are UTC minute offsets.
import { banking, rulebook } from './rules.js'
export const workflows = Object.keys(banking.workflows)
export const limit = 8 * 1024 * 1024
export function validate(data, book = rulebook(data?.rules)) {
  function check(condition, msg) {
    if (!condition) throw new Error(msg)
  }
  const str = (s) => typeof s === 'string' && /^[A-Za-z0-9._-]{1,48}$/.test(s)
  const int = (n, max = 1439) => Number.isSafeInteger(n) && n >= 0 && n <= max
  // The workflow's own rule decides which fields every run and record must carry.
  const comparable = (item, { match }) =>
    Object.entries(match).every(
      ([field, type]) =>
        Object.hasOwn(item, field) &&
        (type === 'id' ? str(item[field]) : int(item[field], 1e9)),
    )
  check(
    data?.schema === 1 &&
      typeof data.date === 'string' &&
      /^\d{4}-\d\d-\d\d$/.test(data.date) &&
      Number.isFinite(Date.parse(data.date)) &&
      new Date(data.date).toISOString().startsWith(data.date + 'T'),
    'Expected schema 1 and a valid UTC date.',
  )
  for (const name of ['runs', 'ledger', 'signals'])
    check(
      Array.isArray(data[name]) && data[name].length <= 30000,
      'Expected up to 30,000 ' + name + ' entries.',
    )
  check(
    data.runs.length > 0 && data.runs.length <= 10000,
    'Provide between 1 and 10,000 runs.',
  )
  check(data.asOf === undefined || int(data.asOf), 'Invalid UTC cutoff')
  const cutoff = data.asOf ?? 1439
  const runs = new Map(),
    refs = new Set()
  for (const [i, r] of data.runs.entries()) {
    check(
      r &&
        str(r.id) &&
        !runs.has(r.id) &&
        int(r.minute) &&
        r.minute <= cutoff &&
        (r.providerUsd === undefined ||
          (Number.isFinite(r.providerUsd) &&
            r.providerUsd >= 0 &&
            r.providerUsd <= 1000000)) &&
        Object.hasOwn(book.workflows, r.workflow) &&
        comparable(r, book.workflows[r.workflow]) &&
        str(r.version) &&
        typeof r.agentOk === 'boolean' &&
        typeof r.accepted === 'boolean' &&
        int(r.attempts, 100) &&
        r.attempts >= 1 &&
        int(r.tokens, 1e7),
      'Invalid or duplicate run at index ' + i,
    )
    runs.set(r.id, r)
  }
  const linked = (x) =>
    x &&
    runs.has(x.id) &&
    int(x.minute) &&
    x.minute <= cutoff &&
    x.minute >= runs.get(x.id).minute
  for (const [i, e] of data.ledger.entries()) {
    const rule = linked(e) && book.workflows[runs.get(e.id).workflow]
    check(
      rule &&
        str(e.ref) &&
        !refs.has(e.ref) &&
        comparable(e, rule) &&
        [rule.done, rule.waiting, rule.failed].some((states) =>
          states.includes(e.status),
        ),
      'Invalid or duplicate ledger record at index ' + i,
    )
    refs.add(e.ref)
  }
  for (const [i, s] of data.signals.entries()) {
    check(
      linked(s) &&
        Object.hasOwn(book.signals, s.code) &&
        book.signals[s.code].source === s.source,
      'Invalid diagnostic signal at index ' + i,
    )
  }
  return data
}
