import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import XLSX from 'xlsx'
import { app } from '../apps/api/server.ts'
import { chroma, chromaClient } from '../apps/api/features/assistant/chroma.ts'
import { assist } from '../apps/api/features/assistant/service.ts'
import { openai } from '../apps/api/features/assistant/openai.ts'
import { chunkText, extractText } from '../apps/api/features/knowledge/extract.ts'
import { documentId, knowledgeStore } from '../apps/api/features/knowledge/store.ts'
import { agentContext, profile } from '../apps/api/features/auth/policy.ts'
import { memoryPlugins } from '../apps/api/features/plugins/service.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import type { Role, UserProfile } from '../packages/contracts/auth.ts'
import { agentTemplates } from '../packages/contracts/agents.ts'
import { defaults } from '../packages/contracts/config.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'

type Row = { doc: string; meta: Record<string, unknown>; embedding: number[] }
type Where = Record<string, unknown>

// In-memory ChromaDB v2 with several collections and simple equality filters.
function fakeChroma() {
  const collections = new Map<string, Map<string, Row>>()
  const matches = (meta: Record<string, unknown>, where?: Where) =>
    !where || Object.entries(where).every(([key, value]) => meta[key] === value)
  const transport: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname
    if (path.endsWith('/heartbeat')) return Response.json({})
    if (init?.method === 'GET') {
      const name = decodeURIComponent(path.split('/').at(-1)!)
      return collections.has(name) ? Response.json({ id: 'id-' + name }) : new Response('missing', { status: 404 })
    }
    if (init?.method === 'DELETE') {
      collections.delete(decodeURIComponent(path.split('/').at(-1)!))
      return Response.json({})
    }
    const body = JSON.parse(String(init?.body))
    if (path.endsWith('/collections')) {
      if (!collections.has(body.name)) collections.set(body.name, new Map())
      return Response.json({ id: 'id-' + body.name })
    }
    const [id, op] = path.split('/').slice(-2)
    const rows = collections.get(decodeURIComponent(id).replace(/^id-/, ''))
    if (!rows) return new Response('missing', { status: 404 })
    if (op === 'add' || op === 'upsert') {
      body.ids.forEach((key: string, i: number) =>
        rows.set(key, { doc: body.documents[i], meta: body.metadatas[i], embedding: body.embeddings[i] }))
      return Response.json({})
    }
    const selected = [...rows].filter(([key, row]) => (!body.ids || body.ids.includes(key)) && matches(row.meta, body.where))
    if (op === 'delete') {
      for (const [key] of selected) rows.delete(key)
      return Response.json({})
    }
    if (op === 'get')
      return Response.json({
        ids: selected.map(([key]) => key), documents: selected.map(([, r]) => r.doc),
        metadatas: selected.map(([, r]) => r.meta), embeddings: selected.map(([, r]) => r.embedding),
      })
    const distance = (row: Row) => row.embedding.reduce((sum, n, i) => sum + (n - body.query_embeddings[0][i]) ** 2, 0)
    const nearest = selected.map(([, row]) => row).sort((a, b) => distance(a) - distance(b)).slice(0, body.n_results)
    return Response.json({
      documents: [nearest.map((r) => r.doc)], metadatas: [nearest.map((r) => r.meta)], distances: [nearest.map(distance)],
    })
  }
  const client = chromaClient('http://127.0.0.1:8010', transport)
  return { collections, client, knowledge: knowledgeStore('http://127.0.0.1:8010', transport, client), memory: chroma('http://127.0.0.1:8010', transport, client) }
}

function zip(files: Record<string, string>) {
  const cfb = XLSX.CFB.utils.cfb_new()
  for (const [path, text] of Object.entries(files)) XLSX.CFB.utils.cfb_add(cfb, path, Buffer.from(text, 'utf8'))
  return Buffer.from(XLSX.CFB.write(cfb, { type: 'buffer', fileType: 'zip' }) as Uint8Array)
}

const make = (id: string, role: Role) => profile({
  _id: id, username: id, name: id, role, active: true, revision: 'v1', passwordHash: 'test-only',
})

test('knowledge import scans text from PDF, sheets, Word, slides, Markdown, SQL and legacy Thai text', async () => {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['แผนก', 'ชั่วโมง'], ['ครัว', 12]]), 'สรุป')
  const cases: [string, Buffer, string, RegExp][] = [
    ['policy.docx', zip({ 'word/document.xml': '<w:p><w:r><w:t>ลาพักร้อน 10 วัน</w:t></w:r><w:r><w:tab/><w:t>&amp; สะสมได้</w:t></w:r></w:p>' }), 'document', /ลาพักร้อน 10 วัน\t& สะสมได้/],
    ['deck.pptx', zip({
      'ppt/slides/slide2.xml': '<a:p><a:t>สอง</a:t></a:p>', 'ppt/slides/slide1.xml': '<a:p><a:t>นโยบาย OT</a:t></a:p>',
      'ppt/notesSlides/notesSlide1.xml': '<a:p><a:t>โน้ต</a:t></a:p>',
    }), 'slides', /\[สไลด์ 1\]\nนโยบาย OT\nบันทึกผู้บรรยาย: โน้ต\n\n\[สไลด์ 2\]\nสอง/],
    ['ot.xlsx', Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })), 'sheet', /\[ชีต สรุป\]\nแผนก \| ชั่วโมง\nครัว \| 12/],
    ['ot.csv', Buffer.from('แผนก,ชั่วโมง\nครัว,12\n'), 'sheet', /แผนก \| ชั่วโมง\nครัว \| 12/],
    ['guide.md', Buffer.from('# คู่มือ\n\nขั้นตอนที่ 1'), 'text', /^# คู่มือ\n\nขั้นตอนที่ 1$/],
    ['query.sql', Buffer.from("SELECT * FROM ot WHERE dept = 'ครัว';"), 'text', /dept = 'ครัว'/],
    ['legacy.txt', Buffer.from([0xa1, 0xd2, 0xc3, 0xc5, 0xd2]), 'text', /^การลา$/],
    ['page.html', Buffer.from('<p>ระเบียบ</p><script>alert(1)</script><p>&lt;ข้อ 2&gt;</p>'), 'text', /^ระเบียบ\n<ข้อ 2>$/],
    ['brief.pdf', readFileSync('docs/0_ใบโจทย์.pdf'), 'pdf', /\[หน้า 1\]\nแบบทดสอบทำจริง/],
  ]
  for (const [name, data, kind, pattern] of cases) {
    const result = await extractText(name, data)
    assert.equal(result.kind, kind, name)
    assert.match(result.text, pattern, name)
  }
  await assert.rejects(extractText('old.doc', Buffer.from('x')), /ยังไม่รองรับไฟล์ .doc/)
  await assert.rejects(extractText('broken.docx', Buffer.from('not a zip')), /อ่านไฟล์นี้ไม่ได้/)
  await assert.rejects(extractText('empty.txt', Buffer.from('  \n ')), /ไม่พบข้อความ/)
})

test('chunks stay near the target size and overlap so split sentences are still found', () => {
  const text = Array.from({ length: 40 }, (_, i) => 'ย่อหน้าที่ ' + i + ' ' + 'ข้อความ'.repeat(20)).join('\n\n')
  const chunks = chunkText(text)
  assert.ok(chunks.length > 5)
  assert.ok(chunks.every((chunk) => chunk.length <= 1200))
  // The next chunk repeats the end of the previous one.
  assert.ok(chunks[1].includes(chunks[0].slice(-40)))
  assert.equal(chunkText('x'.repeat(3500)).length, 4)
})

test('the knowledge base is separate from agent memory, filters by role and replaces re-imported files', async () => {
  const { collections, knowledge, memory } = fakeChroma()
  const base = { kind: 'text' as const, chars: 10, bytes: 10, importedBy: 'hr', importedAt: 1 }
  await knowledge.add({ ...base, id: documentId('leave.md'), title: 'ระเบียบการลา', filename: 'leave.md', chunks: 1, audience: ['hr', 'employee'] },
    ['พนักงานลาพักร้อนได้ปีละ 10 วัน'])
  await knowledge.add({ ...base, id: documentId('pay.md'), title: 'โครงสร้างเงินเดือน', filename: 'pay.md', chunks: 1, audience: ['hr'] },
    ['ตารางเงินเดือนลาพักร้อนผู้บริหาร'])
  const employee = await knowledge.search('ลาพักร้อนได้กี่วัน', 'employee')
  assert.deepEqual(employee.map((hit) => hit.title), ['ระเบียบการลา'])
  assert.deepEqual(new Set((await knowledge.search('ลาพักร้อน', 'hr')).map((hit) => hit.title)), new Set(['ระเบียบการลา', 'โครงสร้างเงินเดือน']))
  assert.deepEqual(await knowledge.search('ลาพักร้อน', 'manager'), [])
  // Same filename again: the old chunks are replaced, not duplicated.
  await knowledge.add({ ...base, id: documentId('LEAVE.md'), title: 'ระเบียบการลา v2', filename: 'LEAVE.md', chunks: 1, audience: ['employee'] },
    ['ลาพักร้อนได้ปีละ 12 วัน'])
  assert.deepEqual((await knowledge.search('ลาพักร้อน', 'employee')).map((hit) => hit.text), ['ลาพักร้อนได้ปีละ 12 วัน'])
  assert.deepEqual((await knowledge.list()).map((doc) => doc.title).sort(), ['ระเบียบการลา v2', 'โครงสร้างเงินเดือน'])
  // Each personal agent's memory lives in its own collection, never the knowledge base's.
  await memory.remember('a'.repeat(64), { question: 'ฉันชอบคำตอบสั้น', reply: 'ok', at: 1 })
  await memory.remember('b'.repeat(64), { question: 'ฉันอยู่แผนกครัว', reply: 'ok', at: 1 })
  assert.deepEqual([...collections.keys()].sort(), [
    'agent-memory-' + 'a'.repeat(40), 'agent-memory-' + 'b'.repeat(40), 'senizens_knowledge_chunks_v1', 'senizens_knowledge_docs_v1',
  ])
  assert.deepEqual((await memory.recall('b'.repeat(64), 'ชอบคำตอบสั้น')).map((m) => m.question), ['ฉันอยู่แผนกครัว'])
  await knowledge.remove(documentId('pay.md'))
  assert.deepEqual(await knowledge.search('เงินเดือน', 'hr'), [])
})

test('memories in the old shared collection move to their own agent on first use', async () => {
  const { collections, memory } = fakeChroma()
  const a = 'a'.repeat(64)
  const b = 'b'.repeat(64)
  const row = (owner: string, question: string) =>
    ({ doc: JSON.stringify({ question, reply: 'r', at: 1 }), meta: { owner }, embedding: Array(1024).fill(0) })
  collections.set('senizens_chat_lexical_v1', new Map([
    [a + ':1', row(a, 'คำถามของ A')], [a + ':last', row(a, 'คำถามของ A')], [b + ':last', row(b, 'คำถามของ B')],
  ]))
  assert.deepEqual((await memory.recall(a, 'อะไรก็ได้')).map((m) => m.question), ['คำถามของ A'])
  assert.deepEqual([...collections.get('agent-memory-' + 'a'.repeat(40))!.keys()].sort(), [a + ':1', a + ':last'])
  // Only A's rows moved; B's stay until B's agent is used.
  assert.deepEqual([...collections.get('senizens_chat_lexical_v1')!.keys()], [b + ':last'])
})

test('agents start from their role baseline and use the knowledge base as their primary source', async () => {
  const { knowledge } = fakeChroma()
  await knowledge.add({
    id: documentId('ot-policy.md'), title: 'นโยบาย OT', filename: 'ot-policy.md', kind: 'text', chunks: 1, chars: 40, bytes: 40,
    audience: ['employee', 'manager'], importedBy: 'hr', importedAt: 1,
  }, ['การทำ OT ต้องได้รับอนุมัติจากหัวหน้าแผนกล่วงหน้าอย่างน้อย 1 วัน'])
  const question = 'ขั้นตอนขออนุมัติ OT ล่วงหน้า'
  const unclear = () => ({ title: 'OT', summary: 'ไม่เข้าใจ', suggestions: [], context: { month: '2026-11' }, clarify: true })
  // Without AI, a question the OT calculator cannot answer comes from the knowledge base.
  const offline = await assist({ knowledge }, { ...defaults, aiChat: false, aiMemory: false }, '', question, unclear, undefined, 'employee')
  assert.match(offline.title, /นโยบาย OT/)
  assert.match(offline.summary, /อนุมัติจากหัวหน้าแผนก/)
  assert.deepEqual(offline.knowledge, [{ title: 'นโยบาย OT', filename: 'ot-policy.md' }])
  // A role outside the document's audience gets nothing from it.
  const blocked = await assist({ knowledge }, { ...defaults, aiChat: false, aiMemory: false }, '', question, unclear, undefined, 'executive')
  assert.equal(blocked.knowledge, undefined)
  // With AI, the model receives the excerpts and this user's role-based persona.
  const inputs: string[] = []
  const chat = openai('test-only', 'test-model', async (_url, init) => {
    inputs.push(JSON.parse(String(init?.body)).input)
    return Response.json({ object: 'response', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ title: 'AI', summary: 'ต้องขออนุมัติล่วงหน้า', cards: [], suggestions: [] }) }] }] })
  })
  const user = make('u1', 'employee')
  assert.equal(user.agent.template, agentTemplates.employee.label)
  const answer = await assist({ knowledge, chat }, { ...defaults, aiMemory: false }, '', question, unclear, agentContext(user), 'employee')
  const payload = JSON.parse(inputs[0])
  assert.equal(payload.knowledge[0].title, 'นโยบาย OT')
  assert.equal(payload.agent.persona, agentTemplates.employee.persona)
  assert.deepEqual(answer.knowledge, [{ title: 'นโยบาย OT', filename: 'ot-policy.md' }])
})

test('knowledge upload accepts raw files only from roles the Knowledge Import plugin allows', async (t) => {
  const { knowledge } = fakeChroma()
  let requester: UserProfile = make('hr', 'hr')
  const auth: AuthService = {
    authenticate: async () => requester, login: async () => null, logout: async () => {},
    list: async () => [], save: async () => undefined, close: async () => {},
  } as unknown as AuthService
  const server = app(loadDataset('docs'), 'dist', async () => defaults, { knowledge }, undefined, undefined, auth, false, undefined, memoryPlugins())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/knowledge'
  const upload = (name: string, body: string, audience = 'employee,hr', type = 'application/octet-stream') =>
    fetch(base + '/import?audience=' + audience, { method: 'POST', body, headers: { 'Content-Type': type, 'X-File-Name': encodeURIComponent(name) } })
  const ok = await upload('คู่มือ OT.md', '# คู่มือ OT\n\nขอ OT ผ่านหัวหน้าแผนก')
  assert.equal(ok.status, 200)
  const { document } = await ok.json()
  assert.deepEqual([document.title, document.kind, document.chunks, document.audience, document.importedBy], ['คู่มือ OT', 'text', 1, ['hr', 'employee'], 'hr'])
  assert.equal((await upload('old.doc', 'x')).status, 422)
  assert.equal((await upload('a.md', 'x', '')).status, 400)
  assert.equal((await upload('a.md', 'x', 'employee', 'application/json')).status, 415)
  const listed = await (await fetch(base)).json()
  assert.deepEqual(listed.documents.map((doc: { filename: string }) => doc.filename), ['คู่มือ OT.md'])
  const search = await fetch(base + '/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'ขอ OT', role: 'employee' }) })
  assert.equal((await search.json()).hits[0].title, 'คู่มือ OT')
  requester = make('emp', 'employee')
  assert.equal((await upload('b.md', 'x')).status, 403)
  assert.equal((await fetch(base)).status, 403)
})
