import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { app } from '../apps/api/server.ts'
import { chroma } from '../apps/api/features/assistant/chroma.ts'
import { qwen } from '../apps/api/features/assistant/qwen.ts'
import { qwencloudCli } from '../apps/api/features/assistant/qwencloud-cli.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assist, assistantHealth, connectAssistant } from '../apps/api/features/assistant/service.ts'
import { vector } from '../apps/api/features/assistant/vector.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'
import { defaults } from '../packages/contracts/config.ts'
import { prompts } from '../packages/contracts/ask.ts'
import { checkMemory } from '../scripts/check-memory.ts'

function mockChroma() {
  type Record = { doc: string; owner: string; embedding: number[] }
  const data = new Map<string, Record>()
  const ops: string[] = []
  const memory = chroma('http://127.0.0.1:8010', async (url, init) => {
    const op = String(url).split('/').at(-1)!
    const body = JSON.parse(String(init?.body))
    ops.push(op)
    assert.equal(init?.method, 'POST')
    assert.equal(new Headers(init.headers).has('Authorization'), false)
    if (op === 'collections') {
      assert.equal(body.get_or_create, true)
      assert.match(String(url), /\/api\/v2\/tenants\/default_tenant\/databases\/default_database\/collections$/)
      return Response.json({ id: 'test-id' })
    }
    assert.match(String(url), /\/test-id\//)
    if (op === 'upsert') {
      for (const [i, id] of body.ids.entries()) {
        assert.equal(body.embeddings[i].length, 1024)
        data.set(id, { doc: body.documents[i], owner: body.metadatas[i].owner, embedding: body.embeddings[i] })
      }
      return Response.json({})
    }
    const owner = body.where.owner
    assert.match(owner, /^[a-f0-9]{64}$/)
    const rows = [...data].filter(([, row]) => row.owner === owner)
    if (op === 'delete') {
      for (const [id] of rows) data.delete(id)
      return Response.json({})
    }
    if (op === 'get') {
      const found = rows.filter(([id]) => body.ids.includes(id))
      return Response.json({
        documents: found.map(([, row]) => row.doc), metadatas: found.map(() => ({ owner })),
      })
    }
    assert.equal(op, 'query')
    const distance = (row: Record) => row.embedding.reduce(
      (total, n, i) => total + (n - body.query_embeddings[0][i]) ** 2, 0,
    )
    const nearest = rows.map(([, row]) => row).sort((a, b) => distance(a) - distance(b)).slice(0, body.n_results)
    return Response.json({
      documents: [nearest.map((row) => row.doc)],
      metadatas: [nearest.map(() => ({ owner }))],
      distances: [nearest.map(distance)],
    })
  })
  return { memory, data, ops }
}

test('the OT API sends Chroma context to Qwen via qwencloud-cli, isolates cookies and respects flags', async (t) => {
  const { memory, data, ops } = mockChroma()
  const requests: string[] = []
  const chat = qwen('test-only', 'test-model', async (request, key) => {
    assert.equal(key, 'test-only')
    const { messages, model, enable_thinking, max_tokens, ...rest } = request as Record<string, any>
    assert.deepEqual(rest, {})
    assert.equal(model, 'test-model')
    assert.equal(enable_thinking, false)
    assert.equal(max_tokens, 700)
    assert.equal(messages.length, 2)
    assert.equal(messages[0].role, 'system')
    assert.match(messages[0].content, /The Senizens/)
    assert.equal(messages[1].role, 'user')
    requests.push(messages[1].content)
    ops.push('chat')
    return { meta: { model: 'test-model' }, data: {
      content: 'คำตอบจากโมเดล\nรายละเอียดเพิ่มเติม', reasoning_content: 'not-for-display', finish_reason: 'stop',
    } }
  })
  let config = defaults
  const health = async () => ({
    mongodb: 'ready', redis: 'ready', matches: true, ttlSeconds: 45,
    aiChat: config.aiChat, aiMemory: config.aiMemory,
  })
  const server = app(loadDataset('docs'), 'dist', async () => config, { memory, chat }, health)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  async function status() {
    const response = await fetch(base + 'health')
    assert.equal(response.status, 200)
    const data = await response.json()
    assert.deepEqual(data.config, await health())
    assert.equal(data.chroma, config.aiMemory ? 'ready' : 'disabled')
    assert.equal(data.qwenEndpoint, 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions')
    assert.doesNotMatch(JSON.stringify(data), /test-only|Bearer|senizens_memory/)
    return data.qwen
  }
  async function browser() {
    const response = await fetch(base + 'catalog')
    const cookie = response.headers.get('set-cookie')!
    assert.match(cookie, /HttpOnly/)
    assert.match(cookie, /SameSite=Strict/)
    assert.doesNotMatch(await response.text(), /test-only/)
    return cookie.split(';')[0]
  }
  const post = (cookie: string, route: string, body: object) => fetch(base + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body),
  })
  async function ask(cookie: string, question: string, preview = false) {
    const response = await post(cookie, 'ask', { question, preview, context: { month: '2026-11' } })
    assert.equal(response.status, 200)
    return response.json()
  }
  const alice = await browser()
  const bob = await browser()
  assert.notEqual(alice, bob)
  await ask(alice, prompts.overview, true)
  assert.deepEqual(ops, [])
  assert.equal(await status(), 'untested')
  assert.deepEqual(ops, ['collections', 'query', 'get'])
  assert.equal(requests.length, 0)
  ops.length = 0
  const note = 'จำไว้ว่าฉันชอบคำตอบสั้น'
  const first = await ask(alice, note)
  assert.equal(first.assistant.memory, 'saved')
  assert.deepEqual(ops, ['query', 'get', 'chat', 'upsert'])
  assert.equal(await status(), 'ready')
  const followup = await ask(alice, prompts.overview)
  assert.equal(followup.assistant.recalled, 1)
  assert.equal(followup.assistant.chat, 'qwen')
  assert.equal(followup.assistant.reply, 'คำตอบจากโมเดล\nรายละเอียดเพิ่มเติม')
  assert.equal(followup.evidence.rows.length, 22)
  const payload = JSON.parse(requests[1])
  assert.equal(payload.memory[0].question, note)
  assert.equal(payload.facts.summary, followup.summary)
  assert.doesNotMatch(requests[1], /"evidence"|"table"|test-only|senizens_memory|not-for-display/)
  await ask(bob, 'จำไว้ว่าฉันอยู่แผนกครัว')
  assert.deepEqual(JSON.parse(requests[2]).memory, [])
  assert.equal((await post(alice, 'memory/clear', { confirm: false })).status, 400)
  assert.equal((await post(alice, 'memory/clear', { confirm: true })).status, 200)
  assert.equal(data.size, 3)
  config = { ...defaults, aiChat: false }
  assert.equal(await status(), 'disabled')
  assert.match((await ask(bob, 'ฉันเคยบอกอะไร')).summary, /แผนกครัว/)
  assert.match((await ask(bob, 'ก่อนหน้านี้ฉันถามอะไรไปบ้าง?')).summary, /แผนกครัว/)
  assert.match((await ask(alice, 'ฉันเคยบอกอะไร')).summary, /ยังไม่พบ/)
  const mine = await ask(bob, 'แผนกของผมมี OT กี่ชั่วโมง')
  assert.equal(mine.context.department, 'ครัว')
  assert.equal(mine.chart.at(-1).hours, 9)
  assert.equal((await ask(alice, 'แผนกของผมมี OT กี่ชั่วโมง')).chart, undefined)
  assert.equal(requests.length, 3)
  config = { ...defaults, aiMemory: false }
  const count = ops.length
  assert.equal(await status(), 'ready')
  await ask(bob, prompts.days)
  assert.deepEqual(ops.slice(count), ['chat'])
  assert.deepEqual(JSON.parse(requests[3]).memory, [])
})

test('memory check detects missing vector results and always cleans up just its own data', async () => {
  const { memory, data } = mockChroma()
  const owner = 'c'.repeat(64)
  await memory.remember(owner, { question: 'คำถามเดิม', reply: 'เดิม', at: 1 })
  const before = [...data]
  await checkMemory(memory)
  assert.deepEqual([...data], before)
  await assert.rejects(checkMemory({
    ...memory,
    recall: async (id, text) => (await memory.recall(id, text)).filter((m) => m.note),
  }), /recall failed/)
  assert.deepEqual([...data], before)
})

test('health distinguishes an enabled feature from a usable service without calling Qwen', async () => {
  const services = connectAssistant({ QWEN_API_KEY: '' })
  assert.deepEqual(await assistantHealth(services, defaults), { qwen: 'missing-key', chroma: 'not-configured' })
  const offline = chroma('http://localhost:8010', async () => { throw new Error('private host details') })
  const pending = qwen('test-key', 'test-model', async () => assert.fail('Unexpected model call'))
  assert.deepEqual(await assistantHealth({ memory: offline, chat: pending }, defaults),
    { qwen: 'untested', chroma: 'unavailable' })
})

test('empty or non-text CLI replies cannot mark Qwen ready', async () => {
  for (const data of [undefined, {}, { content: ' ' }, { content: ['ignore'] }, { content: '', tool_calls: [{}] }]) {
    const chat = qwen('test-only', undefined, async () => ({ meta: {}, data }))
    await assert.rejects(chat('ทดสอบ', null, []), /Empty Qwen reply/)
    assert.equal(chat.status(), 'unavailable')
  }
})

test('a failed provider and failed Chroma do not destroy computed answers or expose credentials', async () => {
  assert.throws(() => qwen('sk-sp-test'), /Token Plan/)
  const broken: typeof fetch = async () => new Response('unexpected upstream secret', { status: 503 })
  const rejected = async () => ({ error: { code: 'invalid_api_key', message: 'unexpected upstream secret', exit_code: 1 } })
  const services = { memory: chroma('http://localhost:8010', broken), chat: qwen('test', 'mock', rejected) }
  const local = { title: 'OT', summary: '123 ชั่วโมง', suggestions: [], context: { month: '2026-11' } }
  const result = await assist(services, defaults, 'test-user', 'สรุป OT', () => local)
  assert.equal(services.chat.status(), 'Qwen CLI invalid_api_key')
  assert.equal(result.assistant?.chat, 'unavailable')
  assert.equal(result.assistant?.memory, 'unavailable')
  assert.equal(result.summary, local.summary)
  assert.doesNotMatch(JSON.stringify(result), /unexpected upstream secret/)
})

test('Thai vectors are normalized and older lexical matches survive newer unrelated turns', async () => {
  const { memory } = mockChroma()
  const owner = 'a'.repeat(64)
  const question = 'ตารางเวรแผนกครัว'
  assert.ok(Math.abs(Math.hypot(...vector(question)) - 1) < 0.0001)
  for (const [at, text] of [question, 'ค่าเดินทาง', 'ผู้ช่วยดูแล'].entries())
    await memory.remember(owner, { question: text, reply: 'test', at })
  const rows = await memory.recall(owner, 'ดูตารางเวรแผนกครัว')
  assert.deepEqual(rows.map((row) => row.question), [question, 'ผู้ช่วยดูแล'])
})

test('the real qwencloud CLI gets only the app key and an isolated config', async (t) => {
  // Keys elsewhere in the server environment must not reach the CLI. No request leaves the machine.
  const dir = mkdtempSync(join(tmpdir(), 'senizens-cli-'))
  const saved = { QWEN_API_KEY: process.env.QWEN_API_KEY, DASHSCOPE_API_KEY: process.env.DASHSCOPE_API_KEY }
  Object.assign(process.env, { QWEN_API_KEY: 'sk-server-env', DASHSCOPE_API_KEY: 'sk-server-env' })
  t.after(() => {
    for (const [name, value] of Object.entries(saved))
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    rmSync(dir, { recursive: true, force: true })
  })
  const result = await qwencloudCli(15000, dir)({ model: 'qwen3.6-flash', messages: [] }, '')
  assert.equal((result as { error: { code: string } }).error.code, 'AUTH_REQUIRED')
  const chat = qwen('sk-test', 'qwen3.6-flash', async () => result)
  await assert.rejects(chat('ทดสอบ', null, []), /Qwen CLI AUTH_REQUIRED/)
  assert.equal(chat.status(), 'Qwen CLI AUTH_REQUIRED')
})
