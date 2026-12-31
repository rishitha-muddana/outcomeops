// The MCP bridge only loads a preconfigured local snapshot. Tool arguments cannot select files.
import { readFileSync } from 'node:fs'
import {
  metrics,
  investigate,
  verify,
  replay,
  diagnose,
  causes,
  readiness,
  fixes,
} from '../docs/lib/engine.js'
import { sample } from '../docs/lib/sample.js'
const data = process.env.OUTCOMEOPS_FILE
  ? JSON.parse(readFileSync(process.env.OUTCOMEOPS_FILE, 'utf8'))
  : sample(process.env.OUTCOMEOPS_SCENARIO)
const rows = verify(data)
const { tool, id, changes, coverage } = JSON.parse(readFileSync(0, 'utf8'))
let answer
switch (tool) {
  case 'summary':
    answer = {
      date: data.date,
      metrics: metrics(rows),
      signals: investigate(rows).map(({ versions, ...item }) => item),
      readiness: readiness(rows),
      changes: Object.keys(fixes),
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
      entries: row.entries.map((e) => ({
        minute: e.minute,
        status: e.status,
        accountMatch: e.account === row.account,
        amountMatch: e.cents === row.cents,
      })),
      signals: row.signals.map(({ source, code, minute }) => ({
        source,
        code,
        minute,
      })),
      hypothesis: key,
      check: causes[key]?.[1],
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
