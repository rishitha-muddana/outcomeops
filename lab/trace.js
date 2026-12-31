// Turn an agent's own trace into the run record OutcomeOps checks. The events follow the
// TrueForge format, so the same reader works for the built-in loop and a TrueForge session.
// Account and amount come from the customer's request, never from what the agent typed.
const parse = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
// Small models often send true as text. Reading that as a failure would invent alarms.
const yesNo = (value) =>
  ({ true: true, false: false })[String(value).trim().toLowerCase()] ?? null
const toolName = (call) => call.toolInfo?.name ?? call.function?.name

export function runFromTrace(
  events,
  request,
  { action = 'create_transfer', report = 'report_result' } = {},
) {
  const calls = [],
    replies = new Map()
  let tokens = 0
  for (const e of events) {
    if (e.type === 'model.message') {
      tokens += (e.usage?.inputTokens ?? 0) + (e.usage?.outputTokens ?? 0)
      for (const call of e.toolCalls ?? [])
        calls.push({
          id: call.id,
          name: toolName(call),
          input: parse(call.function.arguments || '{}') ?? {},
        })
    } else if (e.type === 'tool.response') replies.set(e.toolCallId, e.content)
  }
  const actions = calls.filter((c) => c.name === action)
  const final = calls.filter((c) => c.name === report).at(-1)
  const claim = final ? yesNo(final.input.completed) : null
  return {
    run: {
      ...request,
      attempts: Math.min(100, Math.max(1, actions.length)),
      tokens,
      // Silence is not a success claim. Only an explicit report counts.
      agentOk: claim === true,
      accepted: actions.some(
        (c) => parse(replies.get(c.id))?.status === 'accepted',
      ),
    },
    acted: actions.length > 0,
    reported: claim !== null,
    sent: actions.map((c) => c.input),
    message: String(final?.input.message ?? '').slice(0, 400),
  }
}
