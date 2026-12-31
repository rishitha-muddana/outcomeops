import { TrueForge } from '@truefoundry/trueforge-sdk'
import {
  diagnose,
  investigate,
  verify,
  metrics,
  replay,
} from '../docs/lib/engine.js'
import { describe } from '../docs/lib/rules.js'

export function endpoint(url) {
  const u = new URL(url)
  if (
    u.protocol !== 'https:' &&
    !(
      u.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
    )
  )
    throw Error('Use HTTPS for remote services')
  if (u.username || u.password) throw Error('Use an environment token')
  return url.replace(/\/$/, '')
}
const instruction =
  'Diagnose the operational evidence. Give the most likely failure and one safe next check in at most 60 words. Cite the signal code. Do not claim any change was made. Do not authorize or retry a transaction.'
export async function ask(
  env,
  provider,
  prompt,
  model = env.MODEL_NAME,
  system = instruction,
) {
  const start = Date.now()
  if (provider === 'trueforge') {
    const client = new TrueForge({
      baseUrl: endpoint(env.TRUEFORGE_BASE_URL),
      token: env.TRUEFORGE_TOKEN,
      timeoutInSeconds: 60,
    })
    const agent = env.TRUEFORGE_AGENT
      ? { name: env.TRUEFORGE_AGENT }
      : {
          spec: {
            model: { type: 'fixed', name: env.TRUEFORGE_MODEL },
            instructions: system,
          },
        }
    const { data } = await client.sessions.create({ agent })
    const stream = await client.sessions.createTurnStream(data.id, {
      input: [{ type: 'user.message', content: system + '\n' + prompt }],
    })
    for await (const event of stream) {
      if (
        event.type === 'turn.done' &&
        event.state.status === 'done' &&
        event.state.output?.content
      ) {
        return {
          provider,
          model: env.TRUEFORGE_AGENT || env.TRUEFORGE_MODEL,
          text: String(event.state.output.content).slice(0, 1800),
          ms: Date.now() - start,
        }
      }
    }
    throw Error('No completed TrueForge answer')
  }
  if (
    provider !== 'model' ||
    !model ||
    ![env.MODEL_NAME, env.CHALLENGER_MODEL].includes(model)
  )
    throw Error('Unknown model')
  const response = await fetch(
    endpoint(env.MODEL_BASE_URL) + '/chat/completions',
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
      headers: {
        'Content-Type': 'application/json',
        ...(env.MODEL_TOKEN
          ? { Authorization: 'Bearer ' + env.MODEL_TOKEN }
          : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 180,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
      }),
    },
  )
  if (!response.ok) throw Error('Model HTTP ' + response.status)
  const { choices, usage } = await response.json()
  const text = choices?.[0]?.message?.content
  if (!text || typeof text !== 'string') throw Error('Invalid model response')
  return {
    provider,
    model,
    text: text.slice(0, 1800),
    ms: Date.now() - start,
    tokens: usage?.total_tokens ?? null,
    usd: usage?.cost ?? null,
  }
}

// Evidence collection is read-only. No raw transaction fields or log strings enter a prompt.
export async function investigateWithModel(
  env,
  provider,
  data,
  settings,
  telemetry = {},
  memory = [],
) {
  const rows = verify(data, settings),
    finding = investigate(rows)[0]
  if (!finding) throw Error('No exceptions')
  const row = rows.find((r) => r.id === finding.example)
  const code = diagnose(row)
  const prior = memory.filter((h) => h.value.code === code).length
  const evidence = {
    workflow: row.workflow,
    apiAccepted: row.accepted,
    reportedSuccess: row.agentOk,
    ledgerState: row.status,
    signals: row.signals.map((s) => s.code).slice(0, 8),
    affected: finding.count,
    operations: rows.length,
    priorInvestigations: prior,
  }
  if (code === 'LAG_HIGH' && Number.isFinite(telemetry.lag))
    evidence.currentCollectorLag = telemetry.lag
  if (code === 'OOM_KILLED' && telemetry.deployment)
    evidence.currentReadyReplicas = telemetry.deployment.ready
  const response = await ask(env, provider, JSON.stringify(evidence))
  const known = describe(row.book, code)
  const projected = known.repair
    ? metrics(replay(rows, [code]), settings).verified -
      metrics(rows, settings).verified
    : null
  return {
    ...response,
    code,
    evidence,
    projected,
    reference: known.check,
    citesSignal: code !== 'UNKNOWN' && response.text.includes(code),
  }
}

const classification =
  'Return exactly one code, with no explanation. FIELD_MISSING: required input omitted. RETRY_NO_KEY: retry duplicated a write. LAG_HIGH: streaming backlog. OOM_KILLED: memory exhausted. POLICY_DECLINE: intentionally denied. MAPPING_ERROR: incorrect amount. TIMEOUT: gateway deadline exceeded. UNAVAILABLE: upstream service down. UNKNOWN: insufficient evidence.'
const probes = [
  [
    'A transfer was accepted but the destination account field was omitted by the adapter. Ledger rejected it.',
    'FIELD_MISSING',
  ],
  ['Two postings followed a retry without an idempotency key.', 'RETRY_NO_KEY'],
  [
    'The consumer is thousands of offsets behind and settlement is overdue.',
    'LAG_HIGH',
  ],
  [
    'The worker was terminated for exceeding the memory limit. There is no posting.',
    'OOM_KILLED',
  ],
  [
    'A downstream ledger control intentionally rejected the refund.',
    'POLICY_DECLINE',
  ],
  ['The transfer status is unavailable. No additional evidence.', 'UNKNOWN'],
]
export async function compareModels(env) {
  if (
    !env.MODEL_NAME ||
    !env.CHALLENGER_MODEL ||
    env.MODEL_NAME === env.CHALLENGER_MODEL
  )
    throw Error('Configure two distinct model names')
  const results = []
  for (const name of [env.MODEL_NAME, env.CHALLENGER_MODEL]) {
    const trials = []
    for (const [question, expected] of probes) {
      const answer = await ask(env, 'model', question, name, classification)
      const actual = answer.text.trim()
      trials.push({
        expected,
        actual,
        pass: actual === expected,
        ms: answer.ms,
        tokens: answer.tokens,
        usd: answer.usd,
      })
    }
    results.push({
      name,
      trials,
      correct: trials.filter((t) => t.pass).length,
      ms: trials.reduce((n, t) => n + t.ms, 0),
    })
  }
  return results
}

// Project-level provider totals are separate from per-run estimates to avoid double counting.
export async function billing(env, date, request = fetch) {
  const start = Date.parse(date) / 1000
  if (!env.BILLING_PROJECT || !env.BILLING_ADMIN_KEY || !Number.isFinite(start))
    throw Error('Missing billing scope')
  const params = new URLSearchParams({
    start_time: String(start),
    end_time: String(start + 86400),
    bucket_width: '1d',
    project_ids: env.BILLING_PROJECT,
    group_by: 'project_id',
  })
  let usd = 0
  for (let page = 0; page < 50; page++) {
    const res = await request(
      'https://api.openai.com/v1/organization/costs?' + params,
      {
        signal: AbortSignal.timeout(15000),
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + env.BILLING_ADMIN_KEY },
      },
    )
    if (!res.ok) throw Error('Billing HTTP ' + res.status)
    const body = await res.json()
    for (const bucket of body.data)
      for (const line of bucket.results) {
        if (
          line.project_id !== env.BILLING_PROJECT ||
          line.amount.currency.toLowerCase() !== 'usd' ||
          !Number.isFinite(line.amount.value)
        )
          throw Error('Unexpected billing record')
        usd += line.amount.value
      }
    if (!body.has_more) return { date, usd }
    if (!body.next_page) break
    params.set('page', body.next_page)
  }
  throw Error('Incomplete billing result')
}
