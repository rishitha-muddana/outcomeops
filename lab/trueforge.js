// Run the same tasks through TrueForge and read back its own session trace.
import { randomUUID } from 'node:crypto'
import { TrueForge } from '@truefoundry/trueforge-sdk'
import { endpoint } from '../runtime/agent.js'
import { instructions } from './loop.js'
import { serveBank } from './mcp.js'

export async function readTrace(client, sessionId) {
  const events = []
  for await (const { event } of await client.sessions.listEvents(sessionId))
    events.push(event)
  return events.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}
export function trueforge(env) {
  if (!env.TRUEFORGE_BASE_URL || !env.TRUEFORGE_MODEL)
    throw Error('Set TRUEFORGE_BASE_URL and TRUEFORGE_MODEL first.')
  const client = new TrueForge({
    baseUrl: endpoint(env.TRUEFORGE_BASE_URL),
    token: env.TRUEFORGE_TOKEN,
    timeoutInSeconds: 120,
  })
  // One temporary tool registration per trial. It is removed again in close().
  const name = 'outcomeops-bank-' + randomUUID().slice(0, 8)
  let host
  async function solve(text, service) {
    if (!host) {
      host = await serveBank(service)
      await client.settings.mcpServers.create({
        manifest: {
          name,
          type: 'remote',
          url: host.url,
          description: 'Pretend bank for an OutcomeOps trial',
        },
      })
    }
    const { data } = await client.sessions.create({
      agent: {
        spec: {
          model: { type: 'fixed', name: env.TRUEFORGE_MODEL },
          instructions,
          mcpServers: [{ name, preload: true }],
          // The default allows 512 model calls per turn. Eight is plenty for one transfer.
          config: {
            iterationLimit: 8,
            askUserQuestions: { enabled: false },
            dynamicSubAgents: { enabled: false },
            generativeUi: { enabled: false },
          },
        },
      },
    })
    const stream = await client.sessions.createTurnStream(data.id, {
      input: [{ type: 'user.message', content: text }],
    })
    for await (const event of stream)
      if (event.type === 'turn.done') {
        if (event.state.status !== 'done')
          throw Error('TrueForge turn ' + event.state.status)
        break
      }
    return readTrace(client, data.id)
  }
  async function close() {
    if (!host) return
    await client.settings.mcpServers.delete(name).catch(() => {})
    await host.close()
  }
  return { solve, close, client }
}
