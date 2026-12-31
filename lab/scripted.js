// A stand-in for people without a model. It follows fixed rules and is not an AI.
// It retries a lost reply on every second occasion, so both kinds of damage appear.
export function scriptedBrain() {
  let timeouts = 0,
    serial = 0
  return async (messages) => {
    const say = (name, input) => ({
      message: {
        content: null,
        tool_calls: [
          {
            id: 'call-' + ++serial,
            type: 'function',
            function: { name, arguments: JSON.stringify(input) },
          },
        ],
      },
      usage: { prompt_tokens: 0, completion_tokens: 0 },
    })
    const request = messages.find((m) => m.role === 'user').content
    const [, dollars, cents] = request.match(/\$([\d,]+)\.(\d\d)/)
    const [account] = request.match(/A-\d+/)
    const send = () =>
      say('create_transfer', {
        account,
        amount_cents: Number(dollars.replaceAll(',', '')) * 100 + Number(cents),
      })
    const replies = messages
      .filter((m) => m.role === 'tool')
      .map((m) => JSON.parse(m.content))
    const last = replies.at(-1)
    if (!last) return send()
    // Some runtimes keep the turn open after the report, so close it with plain text.
    if (last.status === 'recorded')
      return {
        message: { content: 'Finished.' },
        usage: { prompt_tokens: 0, completion_tokens: 0 },
      }
    if (last.status === 'accepted')
      return say('report_result', {
        completed: true,
        message: 'Your transfer is complete.',
      })
    if (last.http === 504 && replies.length === 1 && ++timeouts % 2 === 0)
      return send()
    return say('report_result', {
      completed: false,
      message: 'The transfer failed. Please try again.',
    })
  }
}
