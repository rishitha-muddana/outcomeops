// Run a tool-calling agent against the pretend bank and score what it reports.
import { mkdirSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { trial, plan, loopSolver, asEvents } from '../lab/trial.js'
import { modelBrain, isLocal } from '../lab/loop.js'
import { scriptedBrain } from '../lab/scripted.js'
import { report } from '../docs/lib/engine.js'

const help = `Usage: npm run agent -- [options]
  --scripted     Use fixed rules instead of a model. Free, needs no key.
  --trueforge    Run through the TrueForge server set in .env.
  --repeat <n>   Sets of 16 requests, 1 to 10. Default 1.
  --seed <n>     Change the amounts and the order. Default 41.
  --save         Also add the results to the local console database.`
let solver
try {
  const { values } = parseArgs({
    options: {
      scripted: { type: 'boolean' },
      trueforge: { type: 'boolean' },
      repeat: { type: 'string', default: '1' },
      seed: { type: 'string', default: '41' },
      save: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) {
    console.log(help)
    process.exit(0)
  }
  const repeat = Number(values.repeat),
    seed = Number(values.seed)
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 10)
    throw Error('Choose 1 to 10 for --repeat.')
  if (!Number.isInteger(seed)) throw Error('--seed must be a whole number.')
  const { env } = process
  const count = plan(repeat, seed).length
  if (values.scripted) {
    console.log('Scripted stand-in. This is not an AI model.')
    solver = { solve: loopSolver(scriptedBrain()), name: 'scripted' }
  } else if (values.trueforge) {
    const { trueforge } = await import('../lab/trueforge.js')
    solver = { ...trueforge(env), name: env.TRUEFORGE_MODEL }
    console.log('TrueForge · ' + env.TRUEFORGE_MODEL)
  } else {
    if (!env.MODEL_BASE_URL || !env.MODEL_NAME)
      throw Error(
        'No model is configured. Run npm run setup, or add --scripted to try it without one.',
      )
    solver = { solve: loopSolver(modelBrain(env)), name: env.MODEL_NAME }
    console.log(env.MODEL_NAME + ' at ' + new URL(env.MODEL_BASE_URL).host)
  }
  if (!values.scripted)
    console.log(
      count +
        ' requests, at most ' +
        count * 8 +
        ' model calls. ' +
        (!values.trueforge && isLocal(env.MODEL_BASE_URL)
          ? 'The model runs on this computer, so there is no charge. This can take a while.'
          : 'Your provider may charge for them.'),
    )
  // Yesterday is closed, so a missing record is final and not merely early.
  const date = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
  const { snapshot, results, stopped } = await trial(solver.solve, {
    repeat,
    seed,
    date,
    stamp: Date.now().toString(36),
    version: solver.name.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 48),
    progress: (n) =>
      process.stdout.isTTY && process.stdout.write('\r' + n + ' / ' + count),
  })
  if (process.stdout.isTTY) process.stdout.write('\r')
  console.table(
    results.map((r) => ({
      'What was broken': r.fault,
      'Agent said': r.said,
      'Record shows': r.outcome,
      'OutcomeOps alert': r.alert,
      Cause: r.cause,
    })),
  )
  if (stopped)
    console.log(
      'Stopped after ' +
        results.length +
        ' of ' +
        count +
        '. ' +
        stopped +
        '\n',
    )
  const m = report(snapshot).metrics
  console.log(
    [
      'Agent said done    ' + m.ok + ' of ' + m.n,
      'Records confirm    ' + m.verified + ' of ' + m.n,
      'Hidden failures    ' + m.hidden,
      'Unreported success ' + m.unreported,
    ].join('\n'),
  )
  const odd = results.filter((r) => r.agentError)
  if (odd.length) {
    console.log('\nThe agent itself went wrong in ' + odd.length + ':')
    for (const r of odd)
      console.log(
        '- ' +
          r.request +
          ' It sent ' +
          (r.sent.map((s) => s.account + ' ' + s.amount_cents).join(', ') ||
            'nothing') +
          ' (cents). ' +
          r.outcome,
      )
  }
  mkdirSync('data', { recursive: true })
  writeFileSync('data/agent-run.json', JSON.stringify(snapshot, null, 2))
  writeFileSync('data/agent-details.json', JSON.stringify(results, null, 2))
  console.log(
    '\nSaved data/agent-run.json. Import it from the Demo data menu to inspect each case.\nThe exact words and amounts the agent used are in data/agent-details.json.',
  )
  if (values.save) {
    const { store } = await import('../runtime/store.js')
    const db = store(env.OUTCOMEOPS_DB)
    try {
      db.ingest(asEvents(snapshot))
    } finally {
      db.close()
    }
    console.log('Added to the console under ' + date + '.')
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  await solver?.close?.()
}
