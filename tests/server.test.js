import test from 'node:test'
import assert from 'node:assert/strict'
import { server } from '../server.js'

test('serve only the console and support stateless API requests', async (t) => {
  const app = server()
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve))
  t.after(() => app.close())
  const url = 'http://127.0.0.1:' + app.address().port
  const post = (path, data) =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
  for (const path of [
    '/',
    '/style.css',
    '/app.js',
    '/lib/engine.js',
    '/assets/inter.woff2',
  ])
    assert.equal((await fetch(url + path)).status, 200)
  for (const path of ['/server.js', '/.git/config', '/scripts/report.js'])
    assert.equal((await fetch(url + path)).status, 404)
  const snapshot = await (await fetch(url + '/api/sample')).json()
  const report = await (await post('/api/report', { snapshot })).json()
  assert.equal(report.metrics.hidden, 282)
  const replay = await (
    await post('/api/replay', { snapshot, selected: ['FIELD_MISSING'] })
  ).json()
  assert.equal(replay.changed.length, 179)
  assert.equal((await post('/api/report', { snapshot: {} })).status, 400)
  assert.equal((await fetch(url + '/api/sample?scenario=no')).status, 400)
})
