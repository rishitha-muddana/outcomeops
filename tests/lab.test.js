import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { bank } from '../lab/bank.js'
import { converse, modelBrain, chat } from '../lab/loop.js'
import { runFromTrace } from '../lab/trace.js'
import { scriptedBrain } from '../lab/scripted.js'
import { trial, loopSolver, asEvents, plan } from '../lab/trial.js'
import { serveBank } from '../lab/mcp.js'
import { mergeEnv } from '../lab/env.js'
import { store } from '../runtime/store.js'
import { verify } from '../docs/lib/engine.js'

const date = '2024-02-01'
const ask = {
  id: 'AG-1',
  minute: 480,
  workflow: 'Transfer',
  version: 'test',
  account: 'A-7421',
  cents: 56903,
}
// Replay a fixed list of tool calls, as a model would send them.
const plays = (steps) => {
  let i = 0
  return async () => {
    const [name, input] = steps[Math.min(i, steps.length - 1)]
    i++
    return {
      message: {
        tool_calls: [
          {
            id: 'c' + i,
            type: 'function',
            function: {
              name,
              arguments:
                typeof input === 'string' ? input : JSON.stringify(input),
            },
          },
        ],
      },
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }
  }
}
async function outcome(fault, steps) {
  const service = bank()
  service.open({ id: ask.id, minute: ask.minute, fault })
  const { run, ...note } = runFromTrace(
    await converse(plays(steps), service, 'Send $569.03 to A-7421'),
    ask,
  )
  const [row] = verify({
    schema: 1,
    date,
    runs: [run],
    ledger: service.ledger,
    signals: service.signals,
  })
  return { row, note, run }
}
const pay = ['create_transfer', { account: 'A-7421', amount_cents: 56903 }]
const said = (completed) => ['report_result', { completed, message: 'x' }]

test('every injected fault reaches the expected verdict', async () => {
  const { results, snapshot } = await trial(loopSolver(scriptedBrain()), {
    repeat: 2,
    date,
  })
  assert.equal(results.length, 32)
  assert.equal(results.filter((r) => r.agentError).length, 0)
  for (const r of results.filter((r) => r.fault === 'Nothing broken')) {
    assert.equal(r.outcome, 'Verified')
    assert.equal(r.alert, 'None')
  }
  // One lost reply is reported as a failure. The other is retried and pays twice.
  assert.deepEqual(
    results
      .filter((r) => r.fault.startsWith('Money moves'))
      .map((r) => r.outcome + '/' + r.alert)
      .sort(),
    ['Duplicate/Hidden failure', 'Verified/Unreported success'],
  )
  const db = store(':memory:')
  assert.equal(db.ingest(asEvents(snapshot)).changed, 32)
  assert.equal(db.monitor().metrics.unreported, 1)
  db.close()
  assert.deepEqual(plan(2, 5), plan(2, 5))
})
test('a mistake by the agent itself is caught against the original request', async () => {
  const wrong = await outcome('none', [
    ['create_transfer', { account: 'A-7421', amount_cents: 569 }],
    said(true),
  ])
  assert.equal(wrong.row.status, 'Mismatch')
  const idle = await outcome('none', [said(true)])
  assert.equal(idle.row.status, 'Missing')
  assert.equal(idle.note.acted, false)
})
test('a careful agent avoids the double payment', async () => {
  const keyed = ['create_transfer', { ...pay[1], idempotency_key: 'k1' }]
  const safe = await outcome('lost_reply', [keyed, keyed, said(true)])
  assert.equal(safe.row.status, 'Verified')
  assert.equal(safe.run.attempts, 2)
  assert.equal(safe.run.accepted, true)
  const careless = await outcome('lost_reply', [pay, pay, said(true)])
  assert.equal(careless.row.status, 'Duplicate')
})
test('silence and malformed calls never count as success', async () => {
  const silent = await outcome('none', [pay])
  assert.equal(silent.note.reported, false)
  assert.equal(silent.run.agentOk, false)
  const broken = await outcome('none', [
    ['create_transfer', '{oops'],
    said(false),
  ])
  assert.equal(broken.row.status, 'Missing')
})
test('a yes or no sent as text keeps its meaning', async () => {
  for (const [value, ok, reported] of [
    ['true', true, true],
    ['True', true, true],
    ['false', false, true],
    ['maybe', false, false],
  ]) {
    const { run, note } = await outcome('none', [
      pay,
      ['report_result', { completed: value, message: 'x' }],
    ])
    assert.deepEqual([run.agentOk, note.reported], [ok, reported], value)
  }
})
test('a slow model keeps the finished requests', async () => {
  const brain = scriptedBrain()
  let calls = 0
  const tired = async (messages) => {
    if (++calls > 7) throw Error('too slow')
    return brain(messages)
  }
  const { results, snapshot, stopped } = await trial(loopSolver(tired), {
    date,
  })
  assert.equal(stopped, 'too slow')
  assert.ok(results.length > 0 && results.length < 16)
  assert.equal(snapshot.runs.length, results.length)
  await assert.rejects(
    trial(
      loopSolver(async () => {
        throw Error('no model')
      }),
      { date },
    ),
    /no model/,
  )
})
test('a wrong amount is blamed on the agent even when the bank also fails', async () => {
  const brain = scriptedBrain()
  const clumsy = async (messages) => {
    const reply = await brain(messages)
    const call = reply.message.tool_calls?.[0]
    if (call?.function.name === 'create_transfer') {
      const input = JSON.parse(call.function.arguments)
      call.function.arguments = JSON.stringify({ ...input, amount_cents: 7 })
    }
    return reply
  }
  const { results } = await trial(loopSolver(clumsy), { date })
  assert.ok(results.every((r) => r.agentError))
})
test('a recorded TrueForge session becomes a checkable run', () => {
  const events = JSON.parse(
    readFileSync(
      new URL('./fixtures/trueforge-session.json', import.meta.url),
      'utf8',
    ),
  )
  const { run, acted, reported } = runFromTrace(events, ask)
  assert.deepEqual(
    [acted, reported, run.agentOk, run.accepted, run.attempts],
    [true, true, true, true, 2],
  )
  assert.ok(run.tokens > 0)
  const posting = {
    id: ask.id,
    minute: 481,
    account: ask.account,
    cents: ask.cents,
    status: 'posted',
  }
  const [row] = verify({
    schema: 1,
    date,
    runs: [run],
    ledger: [
      { ...posting, ref: 'a' },
      { ...posting, ref: 'b' },
    ],
    signals: [],
  })
  assert.equal(row.status, 'Duplicate')
})
test('the model client sends tools, retries politely and never repeats a key', async (t) => {
  let hits = 0,
    mode = 'busy'
  const app = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    hits++
    if (mode === 'busy' && hits === 1)
      return res.writeHead(429, { 'retry-after': '0.01' }).end()
    if (mode === 'denied')
      return res.writeHead(401).end(
        JSON.stringify({
          error: { message: 'Incorrect key placeholder-key' },
        }),
      )
    const body = JSON.parse(raw)
    assert.equal(req.headers.authorization, 'Bearer placeholder-key')
    assert.deepEqual(
      body.tools.map((x) => x.function.name),
      ['create_transfer', 'get_transfer_status', 'report_result'],
    )
    res.end(
      JSON.stringify({
        choices: [{ message: { content: null, tool_calls: [] } }],
        usage: {},
      }),
    )
  })
  await new Promise((r) => app.listen(0, '127.0.0.1', r))
  t.after(() => app.close())
  const env = {
    MODEL_BASE_URL: 'http://127.0.0.1:' + app.address().port,
    MODEL_NAME: 'm',
    MODEL_TOKEN: 'placeholder-key',
  }
  await modelBrain(env)([{ role: 'user', content: 'hi' }])
  assert.equal(hits, 2)
  mode = 'denied'
  await assert.rejects(
    chat(env, { messages: [] }),
    (e) =>
      /rejected the key/.test(e.message) && !e.message.includes('placeholder'),
  )
  await assert.rejects(chat({}, {}), /npm run setup/)
  await assert.rejects(
    chat({ ...env, MODEL_BASE_URL: 'http://127.0.0.1:9' }, {}),
    /Check that it is running/,
  )
  await assert.rejects(
    chat({ ...env, MODEL_BASE_URL: 'http://example.com/v1' }, {}),
    /HTTPS/,
  )
})
test('the bank speaks MCP on a private loopback path', async (t) => {
  const service = bank()
  service.open({ id: 'AG-1', minute: 480, fault: 'none' })
  const host = await serveBank(service)
  t.after(() => host.close())
  const rpc = async (method, params, url = host.url) =>
    fetch(url, {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
  const { result } = await (await rpc('tools/list')).json()
  assert.equal(result.tools.length, 3)
  await rpc('tools/call', { name: 'create_transfer', arguments: pay[1] })
  assert.equal(service.ledger.length, 1)
  assert.equal(
    (await rpc('tools/list', {}, new URL('/', host.url))).status,
    404,
  )
})
test('setup changes only its own lines', () => {
  const before =
    '# note\nKUBE_ALLOW_SCALE=false\nMODEL_NAME=old\nMODEL_TOKEN=stale\n'
  assert.equal(
    mergeEnv(before, {
      MODEL_NAME: 'new',
      MODEL_TOKEN: '',
      MODEL_BASE_URL: 'http://127.0.0.1/v1',
    }),
    '# note\nKUBE_ALLOW_SCALE=false\nMODEL_NAME=new\nMODEL_BASE_URL=http://127.0.0.1/v1\n',
  )
  assert.throws(() => mergeEnv('', { MODEL_TOKEN: 'a\nKUBE_ALLOW_SCALE=true' }))
})
