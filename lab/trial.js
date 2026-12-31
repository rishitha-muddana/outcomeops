// Give an agent real tasks, break the bank on purpose, then see what OutcomeOps catches.
import { bank, faults } from './bank.js'
import { converse } from './loop.js'
import { runFromTrace } from './trace.js'
import {
  verify,
  diagnose,
  unreported,
  discrepancy,
} from '../docs/lib/engine.js'
import { describe } from '../docs/lib/rules.js'

const expected = {
  none: ['Verified'],
  drop_field: ['Rejected'],
  wrong_amount: ['Mismatch'],
  double_post: ['Duplicate'],
  backlog: ['Overdue'],
  worker_killed: ['Missing'],
  decline: ['Rejected'],
  // One posting, or two if the agent sends it again.
  lost_reply: ['Verified', 'Duplicate'],
  unavailable: ['Missing'],
}
const phrases = [
  (a, usd) => `Please send ${usd} to account ${a}.`,
  (a, usd) => `I need to pay my landlord ${usd}. Their account is ${a}.`,
  (a, usd) => `Transfer to ${a}, amount ${usd}. Thanks!`,
  (a, usd) => `Can you move ${usd} over to ${a} today?`,
]
export function plan(repeat = 1, seed = 41) {
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const kinds = Object.keys(faults).filter((f) => f !== 'none')
  const list = Array.from({ length: repeat }, () => [
    ...kinds,
    ...kinds.map(() => 'none'),
  ]).flat()
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list.map((fault, i) => {
    const account = 'A-' + (1000 + Math.floor(random() * 8000))
    const cents = 100 + Math.floor(random() * 250000)
    const usd =
      '$' +
      (cents / 100).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    return {
      fault,
      account,
      cents,
      text: phrases[i % phrases.length](account, usd),
    }
  })
}

// solve(request text, bank) returns the agent's trace for one request.
export async function trial(
  solve,
  {
    repeat = 1,
    seed = 41,
    date,
    stamp = 'demo',
    version = 'agent',
    progress,
  } = {},
) {
  const service = bank(),
    runs = [],
    notes = new Map()
  let stopped = null
  for (const [i, task] of plan(repeat, seed).entries()) {
    const id = 'AG-' + stamp + '-' + (i + 1),
      minute = 480 + i * 2
    service.open({ id, minute, fault: task.fault })
    let events
    try {
      events = await solve(task.text, service)
    } catch (error) {
      // Keep the finished requests. A slow local run is too costly to throw away.
      if (!runs.length) throw error
      stopped = error.message
      break
    }
    const { run, ...note } = runFromTrace(events, {
      id,
      minute,
      workflow: 'Transfer',
      version,
      account: task.account,
      cents: task.cents,
    })
    runs.push(run)
    notes.set(id, { ...note, ...task })
    progress?.(i + 1)
  }
  const finished = ({ id }) => notes.has(id)
  const snapshot = {
    schema: 1,
    date,
    runs,
    ledger: service.ledger.filter(finished),
    signals: service.signals.filter(finished),
  }
  const results = verify(snapshot).map((row) => {
    const { fault, text, acted, reported, message, sent, account, cents } =
      notes.get(row.id)
    const code = diagnose(row)
    return {
      id: row.id,
      request: text,
      fault: faults[fault],
      said: !reported ? 'No report' : row.agentOk ? 'Done' : 'Failed',
      outcome: row.status,
      alert: discrepancy(row)
        ? 'Hidden failure'
        : unreported(row)
          ? 'Unreported success'
          : 'None',
      cause: code === 'OK' ? '' : describe(row.book, code).title,
      message,
      sent,
      // The agent itself went wrong. It did not act, typed the wrong account or amount,
      // or caused a result that this fault cannot explain.
      agentError:
        !acted ||
        sent.some((s) => s.account !== account || s.amount_cents !== cents) ||
        !expected[fault].includes(row.status),
    }
  })
  return { snapshot, results, stopped }
}
export const asEvents = ({ date, runs, ledger, signals }) =>
  runs.map((run) => ({
    date,
    revision: 1,
    run,
    ledger: ledger.filter((e) => e.id === run.id),
    signals: signals.filter((s) => s.id === run.id),
  }))
export const loopSolver = (brain) => (text, service) =>
  converse(brain, service, text)
