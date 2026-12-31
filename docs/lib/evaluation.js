// Score the checks on damaged evidence. The answer key comes from the generator and is
// never shown to the engine. The damage rates are assumptions, not production measurements.
import { labeled, scenarios } from './sample.js'
import { verify, diagnose, discrepancy, unreported, failed } from './engine.js'
import { rulebook } from './rules.js'

export const damage = {
  clean: {
    label: 'Clean',
    gap: 0,
    late: 0,
    reversed: 0,
    drop: 0,
    swap: 0,
    extra: 0,
  },
  light: {
    label: 'Light',
    gap: 0.002,
    late: 0.002,
    reversed: 0.001,
    drop: 0.05,
    swap: 0.02,
    extra: 0.05,
  },
  moderate: {
    label: 'Moderate',
    gap: 0.01,
    late: 0.01,
    reversed: 0.005,
    drop: 0.15,
    swap: 0.05,
    extra: 0.15,
  },
  heavy: {
    label: 'Heavy',
    gap: 0.03,
    late: 0.03,
    reversed: 0.015,
    drop: 0.3,
    swap: 0.1,
    extra: 0.3,
  },
}

// Return a damaged copy with its corrected answer key. The inputs stay untouched.
export function disturb({ data, truth }, level, seed = 7) {
  if (!Object.hasOwn(damage, level)) throw Error('Unknown damage level')
  const rate = damage[level]
  let state = (seed * 2654435761) >>> 0
  function random() {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const book = rulebook(data.rules)
  const codes = Object.keys(book.signals)
  const pick = (list) => list[Math.floor(random() * list.length)]
  const signal = (run, code) => ({
    id: run.id,
    minute: run.minute,
    source: book.signals[code].source,
    code,
  })
  const runs = new Map(data.runs.map((r) => [r.id, r]))
  const key = new Map([...truth].map(([id, t]) => [id, { ...t }]))
  const gone = new Set(),
    delayed = new Set()
  for (const run of data.runs) {
    const answer = key.get(run.id)
    // Draw every number for every run so that one rate cannot shift another.
    const [gap, late, reversed] = [random(), random(), random()]
    if (answer.done !== true) continue
    if (gap < rate.gap)
      gone.add(run.id) // The export lost a record that exists.
    else if (late < rate.late && book.workflows[run.workflow].waiting.length)
      delayed.add(run.id) // It settles after the day has closed.
    else if (reversed < rate.reversed) {
      answer.done = false // It looks final today and is undone tomorrow.
      answer.cause = 'REVERSED_LATER'
    }
  }
  const ledger = data.ledger
    .filter((e) => !gone.has(e.id))
    .map((e) =>
      delayed.has(e.id)
        ? { ...e, status: book.workflows[runs.get(e.id).workflow].waiting[0] }
        : e,
    )
  const signals = []
  for (const s of data.signals) {
    const [drop, swap] = [random(), random()]
    const other = pick(codes.filter((c) => c !== s.code))
    if (drop < rate.drop) continue
    signals.push(swap < rate.swap ? signal(runs.get(s.id), other) : s)
  }
  for (const run of data.runs) {
    const extra = random(),
      code = pick(codes)
    if (extra < rate.extra) signals.push(signal(run, code))
  }
  return { data: { ...data, ledger, signals }, truth: key }
}

const tally = () => ({ found: 0, missed: 0, falseAlarms: 0 })
function count(score, actual, flagged) {
  if (actual && flagged) score.found++
  else if (actual) score.missed++
  else if (flagged) score.falseAlarms++
}
const rates = ({ found, missed, falseAlarms }) => ({
  found,
  missed,
  falseAlarms,
  caught: found + missed ? found / (found + missed) : null,
  precision: found + falseAlarms ? found / (found + falseAlarms) : null,
})
export function score({ data, truth }, settings = {}) {
  const hidden = tally(),
    receipt = tally(),
    reverse = tally()
  const cause = { correct: 0, wrong: 0, abstained: 0 }
  let scored = 0,
    waiting = 0
  for (const row of verify(data, settings)) {
    const answer = truth.get(row.id)
    if (row.status === 'Pending' || answer.done === null) {
      waiting++
      continue
    }
    scored++
    const bad = !answer.done && row.agentOk
    count(hidden, bad, discrepancy(row))
    // What a team would see if it trusted the API receipt instead.
    count(receipt, bad, row.agentOk && !row.accepted)
    count(reverse, answer.done && !row.agentOk, unreported(row))
    if (!answer.done && failed(row)) {
      const guess = diagnose(row)
      if (guess === 'UNKNOWN') cause.abstained++
      else if (guess === answer.cause) cause.correct++
      else cause.wrong++
    }
  }
  return { scored, waiting, hidden, receipt, reverse, cause }
}
export function evaluate(settings = {}, seeds = [11, 29, 47, 89, 137]) {
  return Object.entries(damage).map(([level, { label }]) => {
    const total = {
      scored: 0,
      waiting: 0,
      hidden: tally(),
      receipt: tally(),
      reverse: tally(),
      cause: { correct: 0, wrong: 0, abstained: 0 },
    }
    for (const scenario of Object.keys(scenarios))
      for (const seed of seeds) {
        const part = score(
          disturb(labeled(scenario, seed), level, seed),
          settings,
        )
        total.scored += part.scored
        total.waiting += part.waiting
        for (const group of ['hidden', 'receipt', 'reverse', 'cause'])
          for (const k of Object.keys(total[group]))
            total[group][k] += part[group][k]
      }
    const { correct, wrong, abstained } = total.cause
    const failures = correct + wrong + abstained
    return {
      level,
      label,
      scored: total.scored,
      waiting: total.waiting,
      hidden: rates(total.hidden),
      receipt: rates(total.receipt),
      reverse: rates(total.reverse),
      cause: {
        ...total.cause,
        correctRate: failures ? correct / failures : null,
        wrongRate: failures ? wrong / failures : null,
        abstainRate: failures ? abstained / failures : null,
      },
    }
  })
}
