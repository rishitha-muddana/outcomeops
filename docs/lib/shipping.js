// A second business with different proof. A label is a promise. A carrier scan is the outcome.
export const shippingRules = {
  workflows: {
    Shipment: {
      system: 'carrier',
      record: 'Carrier scan',
      done: ['picked_up'],
      waiting: ['label_created'],
      failed: ['cancelled'],
      match: { destination: 'id', parcels: 'count' },
      grace: 240,
      approval: true,
    },
    Tracking: {
      system: 'carrier',
      record: 'Tracking reply',
      done: ['answered'],
      match: { destination: 'id' },
      approval: false,
    },
  },
  signals: {
    ADDRESS_INVALID: {
      source: 'Carrier',
      title: 'Address rejected',
      check:
        'The carrier could not read the address. Compare the address format sent by this release with the carrier schema.',
      outcomes: ['Rejected'],
      repair: {
        kind: 'complete',
        name: 'Validate address',
        note: 'Check the address before the label is bought.',
      },
    },
    PICKUP_MISSED: {
      source: 'Carrier',
      title: 'Pickup missed',
      check:
        'The label exists but no driver scanned the parcel. Confirm the pickup booking before promising a date.',
      outcomes: ['Overdue', 'Pending'],
      repair: {
        kind: 'complete',
        name: 'Rebook pickup',
        note: 'Assume a second driver collects the parcel before cutoff.',
      },
    },
    PARCEL_COUNT: {
      source: 'Warehouse',
      title: 'Parcel count',
      check:
        'The driver scanned a different number of parcels. Count the order before contacting the customer.',
      outcomes: ['Mismatch'],
      repair: {
        kind: 'correct',
        fields: ['parcels'],
        name: 'Match parcel count',
        note: 'Send the requested number of parcels.',
      },
    },
    CUSTOMER_CANCELLED: {
      source: 'Orders',
      title: 'Customer cancelled',
      check:
        'The customer cancelled before pickup. Keep the cancellation and confirm any refund.',
      outcomes: ['Rejected'],
      protected: true,
    },
  },
}

export function shipping(seed) {
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const data = {
    schema: 1,
    date: '2026-12-18',
    rules: structuredClone(shippingRules),
    runs: [],
    ledger: [],
    signals: [],
  }
  const truth = new Map()
  for (let i = 0; i < 2400; i++) {
    const minute = Math.floor(i * 0.6),
      late = minute >= 600
    const id = 'SH-' + (52000 + i)
    const workflow = i % 5 === 0 ? 'Tracking' : 'Shipment'
    const destination = 'W-' + (1000 + Math.floor(random() * 8000))
    const parcels = 1 + Math.floor(random() * 4)
    const draw = random(),
      wait = 20 + Math.floor(random() * 200),
      volume = random()
    let code = ''
    if (workflow === 'Shipment') {
      if (draw < 0.01) code = 'UNAVAILABLE'
      else if (draw < 0.022) code = 'CUSTOMER_CANCELLED'
      else if (draw < 0.032) code = 'RETRY_NO_KEY'
      else if (draw < 0.044) code = 'PARCEL_COUNT'
      else if (draw < 0.07) code = 'PICKUP_MISSED'
      else if (late && draw < 0.19) code = 'ADDRESS_INVALID'
    }
    const attempts = code === 'RETRY_NO_KEY' ? 2 : 1
    const run = {
      id,
      minute,
      workflow,
      destination,
      ...(workflow === 'Shipment' ? { parcels } : {}),
      attempts,
      version: late ? 'v2.4' : 'v2.3',
      agentOk: code !== 'UNAVAILABLE',
      accepted: code !== 'UNAVAILABLE',
      tokens: Math.round(700 + volume * 2200) * attempts,
    }
    data.runs.push(run)
    if (code) {
      const source =
        shippingRules.signals[code]?.source ??
        { UNAVAILABLE: 'Gateway', RETRY_NO_KEY: 'Adapter' }[code]
      data.signals.push({ id, minute, source, code })
    }
    const scan = workflow === 'Tracking' ? minute : minute + wait
    const open =
      scan > 1439 && !['UNAVAILABLE', 'ADDRESS_INVALID'].includes(code)
    truth.set(id, {
      done: open && code !== 'CUSTOMER_CANCELLED' ? null : !code,
      cause: code,
    })
    if (!run.accepted) continue
    const cancelled = ['ADDRESS_INVALID', 'CUSTOMER_CANCELLED'].includes(code)
    const status = cancelled
      ? 'cancelled'
      : workflow === 'Tracking'
        ? 'answered'
        : code === 'PICKUP_MISSED' || scan > 1439
          ? 'label_created'
          : 'picked_up'
    const entry = {
      id,
      ref: 'LB-' + i,
      minute: status === 'picked_up' ? scan : minute,
      destination,
      ...(workflow === 'Shipment'
        ? { parcels: code === 'PARCEL_COUNT' ? parcels + 1 : parcels }
        : {}),
      status,
    }
    data.ledger.push(entry)
    if (code === 'RETRY_NO_KEY')
      data.ledger.push({ ...entry, ref: entry.ref + '-B' })
  }
  return { data, truth }
}
