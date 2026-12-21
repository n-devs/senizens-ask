import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { app } from '../apps/api/server.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'
import { prompts, maxQuestion } from '../packages/contracts/ask.ts'
import { defaults } from '../packages/contracts/config.ts'

test('Elit serves the chat API, enforces input limits and keeps source files private', async (t) => {
  let suggestions = true
  let unavailable = false
  const dataset = loadDataset('docs')
  let postgresOffline = false
  const server = app(async () => {
    if (postgresOffline) throw new Error('database offline')
    return dataset
  }, 'dist', async () => {
    if (unavailable) throw new Error('storage offline')
    return { ...defaults, suggestions }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  const post = (data: unknown, type = 'application/json') =>
    fetch(base + '/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': type },
      body: JSON.stringify(data),
    })
  const valid = { question: prompts.overview, context: { month: '2026-11' } }
  const [catalog, reply, missing, oversize, wrongType, badContext, privateDoc] = await Promise.all([
    fetch(base + '/api/catalog'),
    post(valid),
    post({}),
    post({ ...valid, question: 'ก'.repeat(maxQuestion + 1) }),
    post(valid, 'text/plain'),
    post({ ...valid, context: { month: '2026-09' } }),
    fetch(base + '/docs/0_ใบโจทย์.pdf'),
  ])
  const data = await catalog.json()
  assert.equal((await fetch(base + '/api/health')).status, 404)
  assert.equal(data.sources.length, 3)
  assert.deepEqual(data.config, { ...defaults, aiChat: false, aiMemory: false })
  const result = await reply.json()
  assert.equal(result.change, '+240 ชม.')
  assert.ok(result.suggestions.length)
  suggestions = false
  assert.deepEqual((await (await post(valid)).json()).suggestions, [])
  unavailable = true
  assert.equal((await fetch(base + '/api/catalog')).status, 503)
  assert.equal((await post(valid)).status, 503)
  unavailable = false
  postgresOffline = true
  assert.equal((await post(valid)).status, 503)
  postgresOffline = false
  assert.equal((await post(valid)).status, 200)
  assert.deepEqual(
    [missing, oversize, wrongType, badContext, privateDoc].map((r) => r.status),
    [400, 400, 415, 400, 404],
  )
})
