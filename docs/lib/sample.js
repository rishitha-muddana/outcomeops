// Generate a repeatable workload. Downstream records are independent of trace success.
import { shipping } from './shipping.js'
export const scenarios = {
  release: 'Mapping regression',
  queue: 'Consumer backlog',
  memory: 'Pod memory pressure',
  control: 'Control day',
  lost: 'Lost responses',
  shipping: 'Shipping labels',
}
export const sample = (scenario = 'release', seed = 41) =>
  labeled(scenario, seed).data

// The answer key stays outside the snapshot, so the engine can be scored against it.
// done is true, false or null when the day closed before the outcome was known.
export function labeled(scenario = 'release', seed = 41) {
  if (!Object.hasOwn(scenarios, scenario)) throw Error('Unknown scenario')
  if (scenario === 'shipping') return shipping(seed)
  const truth = new Map()
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const data = {
    schema: 1,
    date: '2026-12-18',
    runs: [],
    ledger: [],
    signals: [],
  }
  for (let i = 0; i < 2400; i++) {
    const minute = Math.floor(i * 0.6),
      hour = Math.floor(minute / 60)
    const id = 'OP-' + (84000 + i)
    const workflow =
      i % 5 === 0 ? 'Statement' : i % 3 === 0 ? 'Refund' : 'Transfer'
    const account = 'A-' + (1000 + Math.floor(random() * 8000))
    const cents =
      workflow === 'Statement' ? 0 : Math.floor(random() * 99000) + 100
    const draw = random(),
      noise = random(),
      volume = random()
    const active = hour >= 10 && scenario !== 'control'
    const spike = [
      0.11, 0.19, 0.24, 0.15, 0.21, 0.28, 0.18, 0.19, 0.13, 0.09, 0.12, 0.09,
      0.08, 0.1,
    ][hour - 10]
    let code = '',
      lost = false
    if (workflow !== 'Statement') {
      if (draw < 0.012) code = 'UNAVAILABLE'
      else if (draw < 0.02) code = 'TIMEOUT'
      else if (draw < 0.031) code = 'POLICY_DECLINE'
      else if (draw < 0.043) code = 'RETRY_NO_KEY'
      else if (draw < 0.05) code = 'MAPPING_ERROR'
      else if (draw < 0.061) code = 'LAG_HIGH'
      else if (
        active &&
        draw < 0.061 + spike * (workflow === 'Transfer' ? 1.4 : 0.6)
      ) {
        code = {
          release: 'FIELD_MISSING',
          queue: 'LAG_HIGH',
          memory: 'OOM_KILLED',
          lost: 'TIMEOUT',
        }[scenario]
        // The bank posted the money, then the reply never reached the agent.
        lost = scenario === 'lost'
      }
    }
    const attempts =
      code === 'RETRY_NO_KEY' || (code === 'TIMEOUT' && !lost) ? 2 : 1
    truth.set(id, { done: !code || lost, cause: lost ? '' : code })
    const run = {
      id,
      minute,
      workflow,
      account,
      cents,
      attempts,
      version: hour < 10 || scenario === 'control' ? 'v2.3' : 'v2.4',
      agentOk: code !== 'UNAVAILABLE' && !lost,
      accepted: !['UNAVAILABLE', 'TIMEOUT'].includes(code),
      tokens: Math.round(600 + volume * 2600) * attempts,
    }
    data.runs.push(run)
    if (code) {
      const source = {
        MAPPING_ERROR: 'Adapter',
        FIELD_MISSING: 'Adapter',
        RETRY_NO_KEY: 'Adapter',
        UNAVAILABLE: 'Gateway',
        TIMEOUT: 'Gateway',
        POLICY_DECLINE: 'Ledger',
        LAG_HIGH: 'Kafka',
        OOM_KILLED: 'Kubernetes',
      }[code]
      data.signals.push({ id, minute, source, code })
    }
    if ((!run.accepted && !lost) || code === 'OOM_KILLED') continue
    const status =
      code === 'LAG_HIGH'
        ? 'pending'
        : ['FIELD_MISSING', 'POLICY_DECLINE'].includes(code)
          ? 'rejected'
          : 'posted'
    const entry = {
      id,
      minute: Math.min(1439, minute + Math.floor(noise * 3)),
      ref: 'TX-' + i,
      account,
      cents: code === 'MAPPING_ERROR' ? cents + 100 : cents,
      status,
    }
    data.ledger.push(entry)
    if (code === 'RETRY_NO_KEY')
      data.ledger.push({ ...entry, ref: entry.ref + '-B' })
  }
  return { data, truth }
}
