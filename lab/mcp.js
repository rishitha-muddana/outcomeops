// Serve the pretend bank over MCP on the loopback interface, for agents that run elsewhere.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { tools } from './bank.js'

export async function serveBank(service) {
  // A random path keeps other local programs from calling the bank by accident.
  const path = '/' + randomUUID()
  const app = createServer(async (req, res) => {
    const reply = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(body === undefined ? '' : JSON.stringify(body))
    }
    if (req.url !== path) return reply(404, { error: 'Not found' })
    if (req.method !== 'POST') return reply(405, { error: 'Use POST' })
    let raw = ''
    for await (const chunk of req) {
      raw += chunk
      if (raw.length > 65536) return reply(413, { error: 'Too large' })
    }
    let message
    try {
      message = JSON.parse(raw)
    } catch {
      return reply(400, { error: 'Invalid JSON' })
    }
    const { id, method, params } = message ?? {}
    if (id === undefined) return reply(202)
    const result = (value) => reply(200, { jsonrpc: '2.0', id, result: value })
    if (method === 'initialize')
      return result({
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'outcomeops-bank', version: '1.0.0' },
      })
    if (method === 'ping') return result({})
    if (method === 'tools/list')
      return result({
        tools: tools.map(({ parameters, ...t }) => ({
          ...t,
          inputSchema: parameters,
        })),
      })
    if (method === 'tools/call')
      return result({
        content: [
          {
            type: 'text',
            text: JSON.stringify(service.call(params.name, params.arguments)),
          },
        ],
      })
    reply(200, {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: 'Method not found' },
    })
  })
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve))
  return {
    url: 'http://127.0.0.1:' + app.address().port + path,
    close: () => {
      app.closeAllConnections()
      return new Promise((resolve) => app.close(resolve))
    },
  }
}
