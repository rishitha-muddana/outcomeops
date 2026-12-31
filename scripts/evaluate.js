// Print how the checks hold up when evidence is missing, late or misleading.
import { evaluate } from '../docs/lib/evaluation.js'
const pct = (x) => (x === null ? 'N/A' : (100 * x).toFixed(1) + '%')
const results = evaluate()
if (process.argv.includes('--json'))
  console.log(JSON.stringify(results, null, 2))
else {
  console.table(
    results.map((r) => ({
      Damage: r.label,
      Scored: r.scored,
      'Hidden failures caught': pct(r.hidden.caught),
      Missed: r.hidden.missed,
      'False alarms': r.hidden.falseAlarms,
      'Alarms that were real': pct(r.hidden.precision),
      'Caught by API receipt alone': pct(r.receipt.caught),
      'Unreported successes caught': pct(r.reverse.caught),
    })),
  )
  console.table(
    results.map((r) => ({
      Damage: r.label,
      'Right cause': pct(r.cause.correctRate),
      'Wrong cause': pct(r.cause.wrongRate),
      'Asked for a person': pct(r.cause.abstainRate),
    })),
  )
}
