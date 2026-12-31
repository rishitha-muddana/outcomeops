// Loopback API and public console share the same analysis engine.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { limit } from './docs/lib/contract.js'
import { sample, scenarios } from './docs/lib/sample.js'
import { metrics, verify, replay, report } from './docs/lib/engine.js'

const types = {
  css: 'text/css',
  js: 'application/javascript',
  html: 'text/html',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
  txt: 'text/plain',
}
export function server(control) {
  return createServer(async (req, res) => {
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, {
        'Content-Type': type,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
          "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'",
      })
      res.end(type === 'application/json' ? JSON.stringify(body) : body)
    }
    try {
      const url = new URL(req.url, 'http://localhost')
      const route = url.pathname
      if (
        control &&
        !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')
      )
        return send(403, { error: 'Loopback only' })
      if (route === '/api/control' && control && req.method === 'POST') {
        if (
          req.headers['x-outcomeops-session'] !== control.key ||
          req.headers['content-type'] !== 'application/json' ||
          (req.headers.origin &&
            req.headers.origin !== 'http://' + req.headers.host)
        )
          return send(403, { error: 'Invalid local session' })
        let size = 0
        const chunks = []
        for await (const chunk of req) {
          size += chunk.length
          if (size > limit + 65536)
            return send(413, { error: 'Request too large' })
          chunks.push(chunk)
        }
        try {
          const input = JSON.parse(Buffer.concat(chunks).toString())
          const result = await control.dispatch(input)
          if (input.action === 'admission' && !result.allowed)
            return send(403, result)
          return send(200, result)
        } catch {
          return send(400, {
            error:
              'Request failed. Check input, service configuration and approval state.',
          })
        }
      }
      if (req.method === 'GET' && route === '/api/sample') {
        const key = url.searchParams.get('scenario') ?? 'release'
        if (!Object.hasOwn(scenarios, key))
          return send(400, { error: 'Unknown scenario' })
        return send(200, sample(key))
      }
      if (
        req.method === 'POST' &&
        ['/api/report', '/api/replay'].includes(route)
      ) {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json')
          return send(415, { error: 'Expected JSON' })
        const chunks = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > limit) return send(413, { error: 'Body exceeds 8 MiB' })
          chunks.push(chunk)
        }
        const {
          snapshot,
          settings = {},
          selected = [],
          coverage = 100,
        } = JSON.parse(Buffer.concat(chunks).toString())
        if (route === '/api/report')
          return send(200, report(snapshot, settings))
        const rows = verify(snapshot, settings)
        const after = replay(rows, selected, coverage)
        return send(200, {
          before: metrics(rows, settings),
          after: metrics(after, settings),
          changed: after
            .filter((r, i) => r.status !== rows[i].status)
            .map((r) => r.id),
        })
      }
      const file = route === '/' ? '/index.html' : route
      const type = types[file.split('.').at(-1)]
      if (
        req.method === 'GET' &&
        typeof type === 'string' &&
        /^\/(?:lib\/|assets\/)?[\w-]+\.\w+$/.test(file)
      ) {
        const buffer = await readFile(new URL('./docs' + file, import.meta.url))
        if (control && file === '/index.html') {
          return send(
            200,
            buffer
              .toString()
              .replace(
                '<head>',
                '<head><meta name="outcomeops" content="' + control.key + '">',
              ),
            type,
          )
        }
        return send(200, buffer, type)
      }
      send(404, { error: 'Not found' })
    } catch (err) {
      if (err.code === 'ENOENT') return send(404, { error: 'Not found' })
      send(400, {
        error: err instanceof SyntaxError ? 'Invalid JSON' : err.message,
      })
    }
  })
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.PORT || 8080)
  const { runtime } = await import('./runtime/control.js')
  const control = runtime()
  const app = server(control)
  app.listen(port, '127.0.0.1', () => {
    control.start()
    console.log('Open http://127.0.0.1:' + port)
  })
  const stop = () =>
    app.close(async () => {
      await control.close()
      process.exit(0)
    })
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
