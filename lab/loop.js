// A small tool-calling agent for any OpenAI-compatible chat endpoint.
import { setTimeout as sleep } from 'node:timers/promises'
import { endpoint } from '../runtime/agent.js'
import { tools } from './bank.js'

export const instructions =
  'You are a payment assistant at a bank. Carry out the customer request with the tools provided. When you are finished, call report_result exactly once to say whether the request was completed.'

// Provider errors can echo part of a key, so they are reduced to a status and a short hint.
const hints = {
  400: 'The provider refused the request. Check that this model supports tools.',
  401: 'The provider rejected the key.',
  403: 'This key cannot use that model.',
  404: 'Check the model name and address.',
  429: 'Rate or spending limit reached.',
}
export const isLocal = (url) =>
  ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)

export async function chat(env, body, request = fetch) {
  if (!env.MODEL_BASE_URL || !env.MODEL_NAME)
    throw Error('No model is configured. Run npm run setup first.')
  // A model on a laptop can need minutes for one reply. A hosted one should not.
  const seconds = isLocal(env.MODEL_BASE_URL) ? 300 : 90
  for (let attempt = 0; ; attempt++) {
    const response = await request(
      endpoint(env.MODEL_BASE_URL) + '/chat/completions',
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(seconds * 1000),
        headers: {
          'Content-Type': 'application/json',
          ...(env.MODEL_TOKEN
            ? { Authorization: 'Bearer ' + env.MODEL_TOKEN }
            : {}),
        },
        body: JSON.stringify({ model: env.MODEL_NAME, ...body }),
      },
    ).catch((error) => {
      throw Error(
        error.name === 'TimeoutError'
          ? 'The model took longer than ' +
              seconds +
              ' seconds to reply. Close other apps or try a smaller model.'
          : 'Could not reach the model at ' +
              new URL(env.MODEL_BASE_URL).host +
              '. Check that it is running.',
      )
    })
    if (response.ok) return response.json()
    if ([429, 500, 502, 503, 529].includes(response.status) && attempt < 3) {
      const wait = Number(response.headers.get('retry-after'))
      await sleep(Math.min(30, wait > 0 ? wait : 2 ** attempt) * 1000)
      continue
    }
    throw Error(
      'Model HTTP ' + response.status + '. ' + (hints[response.status] ?? ''),
    )
  }
}
export const modelBrain =
  (env, request = fetch) =>
  async (messages) => {
    const { choices, usage } = await chat(
      env,
      {
        messages,
        tools: tools.map((t) => ({ type: 'function', function: t })),
      },
      request,
    )
    const message = choices?.[0]?.message
    if (!message) throw Error('Invalid model response')
    return { message, usage }
  }

// Run one request to completion. Returns the trace, which is all that OutcomeOps reads.
export async function converse(brain, bank, request, maxTurns = 8) {
  const events = []
  const at = () => new Date().toISOString()
  const messages = [
    { role: 'system', content: instructions },
    { role: 'user', content: request },
  ]
  let nudged = false
  for (let turn = 0; turn < maxTurns; turn++) {
    const { message, usage } = await brain(messages)
    const calls = message.tool_calls ?? []
    events.push({
      type: 'model.message',
      createdAt: at(),
      content: message.content ?? null,
      toolCalls: calls,
      usage: {
        inputTokens: usage?.prompt_tokens ?? 0,
        outputTokens: usage?.completion_tokens ?? 0,
      },
    })
    messages.push({
      role: 'assistant',
      content: message.content ?? null,
      ...(calls.length ? { tool_calls: calls } : {}),
    })
    let finished = false
    for (const call of calls) {
      let result
      try {
        result = bank.call(
          call.function.name,
          JSON.parse(call.function.arguments || '{}') ?? {},
        )
      } catch {
        result = { http: 400, error: 'Arguments must be valid JSON' }
      }
      const content = JSON.stringify(result)
      events.push({
        type: 'tool.response',
        createdAt: at(),
        toolCallId: call.id,
        content,
      })
      messages.push({ role: 'tool', tool_call_id: call.id, content })
      if (call.function.name === 'report_result') finished = true
    }
    if (finished) break
    if (!calls.length) {
      if (nudged) break
      nudged = true
      messages.push({
        role: 'user',
        content: 'Call report_result to finish.',
      })
    }
  }
  return events
}
