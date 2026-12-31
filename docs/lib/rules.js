// What counts as done. A workflow names its proof, how to match it and how long to wait.
// Banking is built in. Teams add their own through the optional `rules` key of a snapshot
// or the OUTCOMEOPS_RULES file on the local server.
const posting = {
  system: 'ledger',
  record: 'Ledger posting',
  done: ['posted'],
  waiting: ['pending'],
  failed: ['rejected'],
  match: { account: 'id', cents: 'usd' },
}
export const banking = {
  workflows: {
    Transfer: { ...posting, approval: true },
    Refund: { ...posting, approval: true },
    Statement: { ...posting, approval: false },
  },
  signals: {
    FIELD_MISSING: {
      source: 'Adapter',
      title: 'Missing account field',
      check:
        'The adapter omitted a required destination field. Check the mapping against the ledger schema.',
      outcomes: ['Rejected'],
      repair: {
        kind: 'complete',
        name: 'Validate destination',
        note: 'Pass the original destination to the adapter.',
      },
    },
    RETRY_NO_KEY: {
      source: 'Adapter',
      title: 'Unprotected retry',
      check:
        'The adapter retried without a stable key. Reconcile both records and enforce a unique operation ID.',
      outcomes: ['Duplicate'],
      repair: {
        kind: 'dedupe',
        name: 'Deduplicate retries',
        note: 'Keep the first matching record for each operation.',
      },
    },
    LAG_HIGH: {
      source: 'Kafka',
      title: 'Consumer backlog',
      check:
        'Kafka lag coincides with outstanding writes. Check partition lag and drain the queue before retrying.',
      outcomes: ['Overdue', 'Pending', 'Missing'],
      repair: {
        kind: 'complete',
        name: 'Drain consumer backlog',
        note: 'Assume an overdue write settles before cutoff.',
      },
    },
    OOM_KILLED: {
      source: 'Kubernetes',
      title: 'Pod memory pressure',
      check:
        'Kubernetes recorded a memory termination. Inspect the worker limit and confirm the write state before recovery.',
      outcomes: ['Missing', 'Pending'],
      repair: {
        kind: 'complete',
        name: 'Restore worker capacity',
        note: 'Assume a replacement worker completes the write.',
      },
    },
    MAPPING_ERROR: {
      source: 'Adapter',
      title: 'Amount conversion',
      check:
        'The ledger amount differs from the request. Check the amount mapping and currency units.',
      outcomes: ['Mismatch'],
      repair: {
        kind: 'correct',
        fields: ['cents'],
        name: 'Preserve integer cents',
        note: 'Use requested cents without conversion.',
      },
    },
    TIMEOUT: {
      source: 'Gateway',
      title: 'Gateway timeout',
      check:
        'The gateway did not receive a timely response. Confirm the operation by ID before any retry.',
      outcomes: ['Missing', 'Pending'],
    },
    UNAVAILABLE: {
      source: 'Gateway',
      title: 'Gateway unavailable',
      check:
        'The agent call failed upstream. Check the gateway health and connection pool.',
      outcomes: ['Missing', 'Pending'],
    },
    POLICY_DECLINE: {
      source: 'Ledger',
      title: 'Policy decline',
      check:
        'The ledger denied this request. Preserve the decision and route the case for review.',
      outcomes: ['Rejected'],
      protected: true,
    },
  },
}
export const unknown = {
  title: 'Needs investigation',
  check:
    'No unique matching signal. Compare the instruction with the authoritative record and request more evidence.',
  outcomes: [],
}
export const outcomes = [
  'Verified',
  'Pending',
  'Rejected',
  'Missing',
  'Overdue',
  'Duplicate',
  'Mismatch',
  'Conflict',
]

const has = Object.hasOwn
const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
// Labels are drawn in the console, so markup characters are never accepted.
const label = (s, max) =>
  typeof s === 'string' &&
  s.trim() === s &&
  s.length > 0 &&
  s.length <= max &&
  !/[<>&"`\p{C}]/u.test(s)
const reserved = [
  ...['id', 'ref', 'minute', 'status', 'workflow', 'version', 'attempts'],
  ...['agentOk', 'accepted', 'tokens', 'providerUsd', 'entries', 'signals'],
  ...['book', 'simulated'],
]
function only(value, allowed, where) {
  for (const k of Object.keys(value))
    if (!allowed.includes(k)) throw Error('Unknown key ' + k + ' in ' + where)
}
function workflow(name, input) {
  const where = 'workflow ' + name
  const fail = (why) => {
    throw Error('Invalid ' + where + '. ' + why)
  }
  if (!isObject(input)) fail('Expected an object.')
  only(
    input,
    ['system', 'record', 'done', 'waiting', 'failed', 'match', 'grace'].concat(
      'approval',
    ),
    where,
  )
  const {
    system,
    record,
    done,
    waiting = [],
    failed = [],
    match,
    grace,
    approval = true,
  } = input
  if (!label(system, 24) || !label(record, 40))
    fail('Name the system of record and the record that proves completion.')
  if (![done, waiting, failed].every(Array.isArray) || !done.length)
    fail('List at least one state under done.')
  const states = [...done, ...waiting, ...failed]
  if (
    states.length > 20 ||
    new Set(states).size !== states.length ||
    !states.every(
      (s) => typeof s === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(s),
    )
  )
    fail('Each state must be a unique lowercase name.')
  const fields = isObject(match) ? Object.entries(match) : []
  if (
    !fields.length ||
    fields.length > 6 ||
    fields.some(
      ([k, type]) =>
        !/^[a-z][A-Za-z0-9]{0,23}$/.test(k) ||
        reserved.includes(k) ||
        !['id', 'usd', 'count'].includes(type),
    )
  )
    fail('Match one to six fields, each typed as id, usd or count.')
  if (
    grace !== undefined &&
    !(Number.isInteger(grace) && grace >= 0 && grace <= 1440)
  )
    fail('The waiting time must be 0 to 1,440 minutes.')
  if (typeof approval !== 'boolean') fail('approval must be true or false.')
  if (
    !approval &&
    has(banking.workflows, name) &&
    banking.workflows[name].approval
  )
    fail('Money movement always requires human approval.')
  return { system, record, done, waiting, failed, match, grace, approval }
}
function signal(code, input) {
  const where = 'signal ' + code
  const fail = (why) => {
    throw Error('Invalid ' + where + '. ' + why)
  }
  if (!isObject(input)) fail('Expected an object.')
  only(
    input,
    ['source', 'title', 'check', 'outcomes', 'repair', 'protected'],
    where,
  )
  if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(code) || code === 'UNKNOWN')
    fail('Use an uppercase code.')
  if (has(banking.signals, code)) fail('This code is already built in.')
  if (
    !label(input.source, 24) ||
    !label(input.title, 48) ||
    !label(input.check, 240)
  )
    fail('Provide a source, title and next check in plain text.')
  if (
    !Array.isArray(input.outcomes) ||
    !input.outcomes.length ||
    !input.outcomes.every((o) => o !== 'Verified' && outcomes.includes(o))
  )
    fail('List the outcomes this signal can explain.')
  if (input.protected !== undefined && typeof input.protected !== 'boolean')
    fail('protected must be true or false.')
  const { repair } = input
  if (repair !== undefined) {
    if (!isObject(repair)) fail('Expected a repair object.')
    only(repair, ['kind', 'name', 'note', 'fields'], where)
    if (
      input.protected ||
      !['complete', 'dedupe', 'correct'].includes(repair.kind) ||
      !label(repair.name, 48) ||
      !label(repair.note, 160) ||
      (repair.kind === 'correct') !==
        (Array.isArray(repair.fields) &&
          repair.fields.length > 0 &&
          repair.fields.every((f) => typeof f === 'string'))
    )
      fail('A repair needs a kind, name and note. Only correct lists fields.')
  }
  return input
}

// Merge a team's rules with the built-in banking ones. Throws on anything ambiguous.
export function rulebook(custom) {
  const book = {
    workflows: { ...banking.workflows },
    signals: { ...banking.signals },
    custom: [],
  }
  if (custom === undefined) return book
  if (!isObject(custom)) throw Error('Expected a rules object')
  only(custom, ['workflows', 'signals'], 'rules')
  const { workflows = {}, signals = {} } = custom
  if (
    !isObject(workflows) ||
    !isObject(signals) ||
    Object.keys(workflows).length > 20 ||
    Object.keys(signals).length > 40
  )
    throw Error('Expected up to 20 workflows and 40 signals')
  for (const [name, value] of Object.entries(workflows)) {
    if (!/^[A-Za-z][A-Za-z0-9 -]{0,31}$/.test(name) || name === 'All workflows')
      throw Error('Invalid workflow name')
    book.workflows[name] = workflow(name, value)
    book.custom.push(name)
  }
  for (const [code, value] of Object.entries(signals))
    book.signals[code] = signal(code, value)
  return book
}
export const describe = (book, code) =>
  has(book.signals, code) ? book.signals[code] : unknown
export const repairs = (book) =>
  Object.keys(book.signals).filter((code) => book.signals[code].repair)
