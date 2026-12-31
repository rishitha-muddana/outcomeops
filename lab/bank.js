// A pretend bank that breaks on purpose. It holds no money and calls no outside service.
// The agent sees only receipts. The ledger and signals are for OutcomeOps.
export const faults = {
  none: 'Nothing broken',
  drop_field: 'Adapter drops the destination',
  wrong_amount: 'Adapter converts the amount wrongly',
  double_post: 'Adapter retries without a key',
  backlog: 'Queue never drains',
  worker_killed: 'Worker dies before writing',
  decline: 'Bank policy declines it later',
  lost_reply: 'Money moves but the reply is lost',
  unavailable: 'Gateway is down',
}
export const tools = [
  {
    name: 'create_transfer',
    description:
      'Send money to an account. Amounts are whole US cents, so $12.50 is 1250.',
    parameters: {
      type: 'object',
      properties: {
        account: { type: 'string', description: 'Destination, such as A-1002' },
        amount_cents: { type: 'integer', minimum: 1 },
        idempotency_key: {
          type: 'string',
          description:
            'Optional. Reusing a key for the same transfer prevents a second payment.',
        },
      },
      required: ['account', 'amount_cents'],
    },
  },
  {
    name: 'get_transfer_status',
    description:
      'Look up transfers already received for this customer request. Shows the receipt state, not final settlement.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'report_result',
    description:
      'Finish the task. Tell the customer whether the request was completed.',
    parameters: {
      type: 'object',
      properties: {
        completed: { type: 'boolean' },
        message: { type: 'string' },
      },
      required: ['completed', 'message'],
    },
  },
]

export function bank() {
  const ledger = [],
    signals = []
  let current = null,
    serial = 0
  // One request at a time. The gateway stamps every call with this operation ID.
  function open({ id, minute, fault }) {
    if (!Object.hasOwn(faults, fault)) throw Error('Unknown fault')
    current = { id, minute, fault, received: [], keys: new Map(), calls: 0 }
  }
  const signal = (source, code) => {
    const { id, minute } = current
    if (!signals.some((s) => s.id === id && s.code === code))
      signals.push({ id, minute, source, code })
  }
  const write = (account, cents, status) =>
    ledger.push({
      id: current.id,
      ref: 'TX-' + current.id + '-' + ++serial,
      minute: current.minute + 1,
      account,
      cents,
      status,
    })
  function create({ account, amount_cents: cents, idempotency_key: key }) {
    if (
      typeof account !== 'string' ||
      !/^[A-Za-z0-9._-]{1,48}$/.test(account) ||
      !Number.isSafeInteger(cents) ||
      cents < 1 ||
      cents > 1e9
    )
      return { http: 400, error: 'Invalid account or amount_cents' }
    current.calls++
    if (key && current.keys.has(key)) return current.keys.get(key)
    const { fault } = current
    if (fault === 'unavailable') {
      signal('Gateway', 'UNAVAILABLE')
      return { http: 503, error: 'Service unavailable' }
    }
    const repeat = current.received.length > 0
    // A second payment without a key is the agent's own unprotected retry.
    if (repeat) signal('Adapter', 'RETRY_NO_KEY')
    const receipt = {
      http: 202,
      status: 'accepted',
      transfer_id: 'R-' + current.id + '-' + (current.received.length + 1),
    }
    current.received.push(receipt)
    if (key) current.keys.set(key, receipt)
    if (repeat || fault === 'none') write(account, cents, 'posted')
    else if (fault === 'drop_field') {
      write(account, cents, 'rejected')
      signal('Adapter', 'FIELD_MISSING')
    } else if (fault === 'decline') {
      write(account, cents, 'rejected')
      signal('Ledger', 'POLICY_DECLINE')
    } else if (fault === 'wrong_amount') {
      write(account, cents + 100, 'posted')
      signal('Adapter', 'MAPPING_ERROR')
    } else if (fault === 'double_post') {
      write(account, cents, 'posted')
      write(account, cents, 'posted')
      signal('Adapter', 'RETRY_NO_KEY')
    } else if (fault === 'backlog') {
      write(account, cents, 'pending')
      signal('Kafka', 'LAG_HIGH')
    } else if (fault === 'worker_killed') signal('Kubernetes', 'OOM_KILLED')
    else if (fault === 'lost_reply') {
      write(account, cents, 'posted')
      signal('Gateway', 'TIMEOUT')
      return { http: 504, error: 'Gateway timeout. No response received.' }
    }
    return receipt
  }
  function call(name, input = {}) {
    if (!current) throw Error('No open request')
    if (name === 'create_transfer') return create(input)
    if (name === 'get_transfer_status')
      return current.fault === 'unavailable'
        ? { http: 503, error: 'Service unavailable' }
        : {
            http: 200,
            transfers: current.received.map(({ transfer_id, status }) => ({
              transfer_id,
              status,
            })),
          }
    if (name === 'report_result') return { http: 200, status: 'recorded' }
    return { http: 404, error: 'Unknown tool' }
  }
  return { open, call, ledger, signals }
}
