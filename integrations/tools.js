// The MCP bridge only loads a preconfigured local snapshot. Tool arguments cannot select files.
import { readFileSync } from 'node:fs'
import {
  metrics,
  investigate,
  verify,
  replay,
  diagnose,
  readiness,
  unreported,
  ruleOf,
} from '../docs/lib/engine.js'
import { describe, repairs } from '../docs/lib/rules.js'
import { sample } from '../docs/lib/sample.js'
const data = process.env.OUTCOMEOPS_FILE
  ? JSON.parse(readFileSync(process.env.OUTCOMEOPS_FILE, 'utf8'))
  : sample(process.env.OUTCOMEOPS_SCENARIO)
const rows = verify(data)
const { book } = rows[0]
const { tool, id, changes, coverage } = JSON.parse(readFileSync(0, 'utf8'))
let answer
switch (tool) {
  case 'summary':
    answer = {
      date: data.date,
      metrics: metrics(rows),
      signals: investigate(rows).map(({ versions, ...item }) => item),
      readiness: readiness(rows),
      unreportedExamples: rows
        .filter(unreported)
        .slice(-3)
        .map((r) => r.id),
      changes: repairs(book),
    }
    break
  case 'evidence': {
    const row = rows.find((r) => r.id === id)
    if (!row) throw Error('No matching operation')
    const key = diagnose(row)
    answer = {
      id,
      minute: row.minute,
      workflow: row.workflow,
      version: row.version,
      agentSuccess: row.agentOk,
      accepted: row.accepted,
      status: row.status,
      completedAfterReportedFailure: unreported(row),
      entries: row.entries.map((e) => ({
        minute: e.minute,
        status: e.status,
        // Report whether each field agrees, never its value.
        matches: Object.fromEntries(
          Object.keys(ruleOf(row).match).map((k) => [k, e[k] === row[k]]),
        ),
      })),
      signals: row.signals.map(({ source, code, minute }) => ({
        source,
        code,
        minute,
      })),
      hypothesis: key,
      check: key === 'OK' ? undefined : describe(book, key).check,
    }
    break
  }
  case 'simulate':
    answer = {
      before: metrics(rows),
      estimated: metrics(replay(rows, changes, coverage)),
      coverage,
      changes,
    }
    break
  default:
    throw Error('Unknown tool')
}
console.log(JSON.stringify(answer))
