import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { app } from '../apps/api/server.ts'
import { chroma } from '../apps/api/features/assistant/chroma.ts'
import { openai, openaiEndpoint, zaiBase } from '../apps/api/features/assistant/openai.ts'
import { assist, assistantHealth, connectAssistant } from '../apps/api/features/assistant/service.ts'
import { vector } from '../apps/api/features/assistant/vector.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'
import { defaults } from '../packages/contracts/config.ts'
import { prompts } from '../packages/contracts/ask.ts'
import { checkMemory } from '../scripts/check-memory.ts'
import { checkAi } from '../scripts/check-ai.ts'
import { readPresentation } from '../apps/api/features/assistant/presentation.ts'

const modelReply = (summary: string, cards: object[] = []) => JSON.stringify({ title: 'AI', summary, cards, suggestions: [] })

function mockChroma() {
  type Record = { doc: string; owner: string; embedding: number[] }
  const data = new Map<string, Record>()
  const ops: string[] = []
  const memory = chroma('http://127.0.0.1:8010', async (url, init) => {
    const op = String(url).split('/').at(-1)!
    if (op === 'heartbeat') {
      ops.push(op)
      assert.equal(init?.method, 'GET')
      return Response.json({ 'nanosecond heartbeat': 1 })
    }
    if (init?.method === 'GET' && op === 'senizens_chat_lexical_v1') {
      // No legacy shared collection to migrate from.
      ops.push('legacy')
      return new Response('missing', { status: 404 })
    }
    if (init?.method === 'DELETE') {
      // Dropping an agent's whole collection (probe cleanup).
      assert.match(decodeURIComponent(op), /^agent-memory-[a-f0-9]{40}$/)
      ops.push('drop')
      return Response.json({})
    }
    const body = JSON.parse(String(init?.body))
    ops.push(op)
    assert.equal(init?.method, 'POST')
    assert.equal(new Headers(init.headers).has('Authorization'), false)
    if (op === 'collections') {
      assert.equal(body.get_or_create, true)
      // One collection per personal agent.
      assert.match(body.name, /^agent-memory-[a-f0-9]{40}$/)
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

test('the OT API sends Chroma context to OpenAI via the npm SDK, isolates cookies and respects flags', async (t) => {
  const { memory, data, ops } = mockChroma()
  const requests: string[] = []
  const chat = openai('test-only', 'test-model', async (url, init) => {
    assert.equal(String(url), openaiEndpoint)
    assert.equal(init?.method, 'POST')
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-only')
    const request = JSON.parse(String(init?.body))
    assert.equal(request.model, 'test-model')
    assert.equal(request.store, false)
    assert.equal(request.max_output_tokens, 2800)
    assert.match(request.instructions, /The Senizens/)
    requests.push(request.input)
    ops.push('chat')
    return Response.json({ object: 'response', output: [
      { type: 'reasoning', summary: [{ text: 'not-for-display' }] },
      { type: 'message', content: [
        { type: 'output_text', text: modelReply('คำตอบจากโมเดล\nรายละเอียดเพิ่มเติม', [{ kind: 'data', source: 'total-ot' }]) },
      ] },
    ] })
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
    assert.equal(data.openaiEndpoint, openaiEndpoint)
    assert.equal(data.model, 'test-model')
    assert.doesNotMatch(JSON.stringify(data), /test-only|Bearer|senizens_memory/)
    return data.openai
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
  // Health only pings ChromaDB; it never creates a memory collection.
  assert.deepEqual(ops, ['heartbeat'])
  assert.equal(requests.length, 0)
  ops.length = 0
  const note = 'จำไว้ว่าฉันชอบคำตอบสั้น'
  const first = await ask(alice, note)
  assert.equal(first.assistant.memory, 'saved')
  assert.deepEqual(ops, ['collections', 'legacy', 'query', 'get', 'chat', 'upsert'])
  assert.equal(await status(), 'ready')
  const followup = await ask(alice, prompts.overview)
  assert.equal(followup.assistant.recalled, 1)
  assert.equal(followup.assistant.chat, 'openai')
  assert.equal(followup.summary, 'คำตอบจากโมเดล\nรายละเอียดเพิ่มเติม')
  assert.equal(followup.title, 'AI')
  assert.equal(followup.assistant.reply, undefined)
  assert.equal(followup.chart, undefined)
  assert.equal(followup.cards[0].value, 252)
  assert.equal(followup.evidence.rows.length, 22)
  const payload = JSON.parse(requests[1])
  assert.equal(payload.memory[0].question, note)
  assert.notEqual(payload.facts.summary, followup.summary)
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

test('health distinguishes an enabled feature from a usable service without calling OpenAI', async () => {
  const services = connectAssistant({ OPENAI_API_KEY: '' })
  assert.deepEqual(await assistantHealth(services, defaults), { openai: 'missing-key', chroma: 'not-configured' })
  const offline = chroma('http://localhost:8010', async () => { throw new Error('private host details') })
  const pending = openai('test-key', 'test-model', async () => assert.fail('Unexpected model call'))
  assert.deepEqual(await assistantHealth({ memory: offline, chat: pending }, defaults),
    { openai: 'untested', chroma: 'unavailable' })
})

test('empty or non-text Responses API replies cannot mark OpenAI ready', async () => {
  for (const content of [[], [{ type: 'output_text', text: ' ' }], [{ type: 'refusal', refusal: 'refusal' }]]) {
    const chat = openai('test-only', undefined, async () => Response.json({ object: 'response', output: [{ type: 'message', content }] }))
    await assert.rejects(chat('ทดสอบ', null, []), /Empty OpenAI reply/)
    assert.equal(chat.status(), 'unavailable')
  }
})

test('a failed provider and failed Chroma do not destroy computed answers or expose credentials', async () => {
  assert.throws(() => openai('sk-sp-test'), /OpenAI API key/)
  const broken: typeof fetch = async () => new Response('unexpected upstream secret', { status: 503 })
  const rejected = async () => Response.json({ error: { message: 'unexpected upstream secret' } }, { status: 401 })
  const services = { memory: chroma('http://localhost:8010', broken), chat: openai('test', 'mock', rejected) }
  const local = { title: 'OT', summary: '123 ชั่วโมง', suggestions: [], context: { month: '2026-11' } }
  const result = await assist(services, defaults, 'test-user', 'สรุป OT', () => local)
  assert.equal(services.chat.status(), 'OpenAI HTTP 401')
  assert.equal(result.assistant?.chat, 'unavailable')
  assert.equal(result.assistant?.memory, 'unavailable')
  assert.equal(result.summary, local.summary)
  assert.doesNotMatch(JSON.stringify(result), /unexpected upstream secret/)
})

test('OpenAI quota errors expose only the safe error code', async () => {
  const chat = openai('test', 'mock', async () => Response.json({
    error: { code: 'insufficient_quota', message: 'private provider details' },
  }, { status: 429 }))
  await assert.rejects(chat('test', null, []))
  assert.equal(chat.status(), 'OpenAI HTTP 429 (insufficient_quota)')
})

test('Z.ai uses Chat Completions through the SDK with memory and local facts', async () => {
  const { memory } = mockChroma()
  const owner = 'b'.repeat(64)
  await memory.remember(owner, { question: 'remember short replies', reply: 'ok', at: 1, note: true })
  const local = { title: 'OT', summary: '123 hours', suggestions: [], context: { month: '2026-11' } }
  const services = connectAssistant({ OPENAI_API_KEY: 'example.secret', OPENAI_URI: zaiBase, OPENAI_MODEL: 'glm-5.4' }, async (url, init) => {
    assert.equal(String(url), zaiBase + '/chat/completions')
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer example.secret')
    const body = JSON.parse(String(init?.body))
    assert.equal(body.model, 'glm-5.4')
    assert.equal(body.reasoning_effort, 'low')
    const payload = JSON.parse(body.messages[1].content)
    assert.equal(payload.facts.summary, local.summary)
    assert.equal(payload.memory[0].question, 'remember short replies')
    return Response.json({ choices: [{ message: { content: modelReply('123 hours'), reasoning_content: 'not-for-display' } }] })
  })
  assert.equal(services.chat?.endpoint, zaiBase + '/chat/completions')
  const result = await assist({ ...services, memory }, defaults, owner, 'summarize OT', () => local)
  assert.equal(result.assistant?.chat, 'zai')
  assert.equal(result.assistant?.model, 'glm-5.4')
  assert.equal(result.summary, '123 hours')
  assert.equal(result.assistant?.recalled, 1)
  assert.equal(services.chat?.status(), 'ready')
  assert.doesNotMatch(JSON.stringify(result), /not-for-display|example.secret/)
  assert.equal(connectAssistant({ OPENAI_API_KEY: 'sk-proj-dummy', OPENAI_URI: zaiBase }).keyIssue, 'invalid-key')
  assert.equal(connectAssistant({ OPENAI_API_KEY: 'example.secret', OPENAI_URI: 'https://example.org' }).keyIssue, 'invalid-endpoint')
})

test('configured Z.ai credentials cannot leak into AI input, replies or new memory', async () => {
  const { memory, data } = mockChroma()
  const owner = 'd'.repeat(64)
  const key = 'privatekey.exampleSecret'
  await memory.remember(owner, { question: 'old ' + key, reply: key, at: 1 })
  const services = connectAssistant({ OPENAI_API_KEY: key, OPENAI_URI: zaiBase }, async (_url, init) => {
    assert.ok(!String(init?.body).includes(key))
    return Response.json({ choices: [{ message: { content: modelReply('echo ' + key) } }] })
  })
  const local = { title: 'OT', summary: '123 hours', suggestions: [], context: { month: '2026-11' } }
  const result = await assist({ ...services, memory }, defaults, owner, 'summarize ' + key, () => local)
  assert.equal(result.assistant?.chat, 'zai')
  assert.ok(result.summary.includes('[redacted API key]'))
  const saved = JSON.parse(data.get(owner + ':last')!.doc)
  assert.ok(!JSON.stringify(saved).includes(key))
})

test('the web AI smoke check actually retrieves a generated identifier and only clears its own memory', async (t) => {
  const { memory, data } = mockChroma()
  const owner = 'e'.repeat(64)
  await memory.remember(owner, { question: 'keep this', reply: 'keep', at: 1 })
  const before = [...data]
  let failRecall = false
  const chat = openai('example.secret', 'glm-5.4', async (_, init) => {
    const body = JSON.parse(String(init?.body))
    const input = JSON.parse(body.messages[1].content)
    const note = input.memory.find((m: { note?: boolean }) => m.note)
    const content = note && !failRecall ? note.question : 'OK'
    return Response.json({ choices: [{ message: { content: modelReply(content) } }] })
  }, zaiBase)
  const server = app(loadDataset('docs'), 'dist', async () => defaults, { chat, memory })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  assert.deepEqual(await checkAi(address.port), { provider: 'zai', model: 'glm-5.4' })
  assert.deepEqual([...data], before)
  failRecall = true
  await assert.rejects(checkAi(address.port), /AI memory recall failed/)
  assert.deepEqual([...data], before)
})

test('generated dashboard selects only known numeric data, deduplicates cards and ignores unknown types', () => {
  const exact = { id: 'ot', card: { kind: 'kpi' as const, title: 'Total OT', value: 252, unit: 'h' } }
  const result = readPresentation(modelReply('Report', [
    { kind: 'data', source: 'ot', value: 9999 },
    { kind: 'data', source: 'ot' },
    { kind: 'data', source: 'invented' },
    { kind: 'html', title: 'bad', text: '<script>' },
    { kind: 'action', title: 'Check roster', text: 'Compare approved shift swaps' },
  ]), [exact], String)
  assert.deepEqual(result.cards, [exact.card, { kind: 'action', title: 'Check roster', text: 'Compare approved shift swaps' }])
  assert.throws(() => readPresentation('{"summary":"missing title"}', [], String), /Invalid AI presentation/)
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
