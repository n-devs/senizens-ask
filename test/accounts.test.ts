import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { app } from '../apps/api/server.ts'
import { createAccountTools } from '../apps/api/features/accounts/tools.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import { openai, zaiBase } from '../apps/api/features/assistant/openai.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'
import { defaults } from '../packages/contracts/config.ts'
import type { Role, UserProfile } from '../packages/contracts/auth.ts'

const dataset = loadDataset('docs')
const token = 'a'.repeat(64)
const make = (username: string, role: Role, active = true) => profile({
  _id: username, username, name: 'Synthetic ' + username, role, active, revision: 'rev1', passwordHash: 'never-expose-hash',
})
const admin = make('admin', 'admin')
const staff = make('staff-demo', 'hr')
const manager = make('manager-demo', 'manager', false)

function fakeAuth() {
  let actor: UserProfile | null = admin
  let writes = 0, reads = 0
  const auth: AuthService = {
    authenticate: async value => value === token ? actor : null,
    login: async () => null, logout: async () => { actor = null },
    list: async () => { reads++; return [admin, staff, manager] },
    save: async (input) => { writes++; return { ...staff, ...input } },
    close: async () => {},
  }
  return { auth, writes: () => writes, reads: () => reads, setActor: (user: UserProfile | null) => { actor = user } }
}

test('account tools filter results, validate proposals and never directly save accounts', async () => {
  const fake = fakeAuth()
  const create = () => createAccountTools(fake.auth, async () => dataset, admin, token)
  const tools = create()
  assert.deepEqual(await tools.execute('account_summary', '{}'), {
    total: 3, active: 2, inactive: 1, roles: { admin: 1, executive: 0, hr: 1, manager: 1, employee: 0 },
  })
  assert.deepEqual(await tools.execute('account_search', '{"active":false}'), {
    matched: 1, accounts: [{ username: 'manager-demo', role: 'manager', active: false, department: undefined }],
  })
  const detail = await tools.execute('account_get', '{"username":"staff-demo"}')
  assert.doesNotMatch(JSON.stringify(detail), /passwordHash|never-expose|revision/)
  assert.deepEqual(await tools.execute('account_prepare', '{"operation":"disable","username":"admin"}'), {
    error: 'Administrator accounts must be managed directly in Account Manager',
  })
  assert.deepEqual(await tools.execute('account_prepare', '{"operation":"update","username":"staff-demo","role":"admin"}'), {
    error: 'Administrator accounts must be managed directly in Account Manager',
  })
  const draftTools = create()
  const output = await draftTools.execute('account_prepare', '{"operation":"disable","username":"staff-demo"}')
  assert.equal((output as { saved: boolean }).saved, false)
  assert.equal(draftTools.draft?.id, staff.id)
  assert.equal(draftTools.draft?.revision, staff.revision)
  assert.equal(draftTools.draft?.user.active, false)
  assert.equal(fake.writes(), 0)
  assert.ok(!Object.hasOwn(draftTools.draft!.user, 'password'))
  assert.deepEqual(await draftTools.execute('account_prepare', '{"operation":"reset_password","username":"staff-demo","password":"secret"}'), { error: 'Invalid tool argument' })
  const bad = create()
  assert.match(JSON.stringify(await bad.execute('account_prepare', '{"operation":"create","username":"new-user","name":"Fake","role":"employee","department":"forged","employee":"T999"}')), /matching employee code/)
  const before = fake.reads()
  fake.setActor(staff)
  assert.deepEqual(await create().execute('account_summary', '{}'), { error: 'Access denied' })
  assert.equal(fake.reads(), before)
})

const final = JSON.stringify({ title: 'บัญชี', summary: 'ร่างพร้อมตรวจสอบ', cards: [], suggestions: [] })

test('Z.ai invokes real backend account tools only for Admin and returns server-owned data and draft', async t => {
  const fake = fakeAuth()
  let modelCalls = 0
  const chat = openai('example.secret', 'glm-5.4', async (_, init) => {
    const request = JSON.parse(String(init?.body))
    modelCalls++
    if (!request.tools) {
      assert.equal(request.messages[1].role, 'user')
      return Response.json({ choices: [{ message: { content: final } }] })
    }
    if (request.messages.length === 2) {
      assert.ok(request.tools.some((tool: { function: { name: string } }) => tool.function.name === 'account_prepare'))
      return Response.json({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [
        { id: '1', type: 'function', function: { name: 'account_summary', arguments: '{}' } },
        { id: '2', type: 'function', function: { name: 'account_prepare', arguments: '{"operation":"disable","username":"staff-demo"}' } },
      ] } }] })
    }
    assert.equal(request.tool_choice, 'none')
    assert.equal(JSON.parse(request.messages.at(-1).content).saved, false)
    assert.equal(JSON.parse(request.messages.at(-2).content).total, 3)
    assert.doesNotMatch(JSON.stringify(request.messages), /never-expose-hash|example.secret/)
    return Response.json({ choices: [{ message: { content: 'ร่างพร้อมตรวจสอบ ยังไม่มีการบันทึก' } }] })
  }, zaiBase)
  const server = app(dataset, 'dist', async () => defaults, { chat }, undefined, undefined, fake.auth)
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close())
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  const cookie = 'senizens_session=' + token
  const post = (route: string, body: object, authCookie = cookie) => fetch(base + '/api/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: authCookie }, body: JSON.stringify(body),
  })
  const ask = () => post('ask', { question: 'ปิดบัญชี staff-demo', context: { month: dataset.catalog.months.at(-1) } })
  const result = await ask()
  assert.equal(result.status, 200)
  const answer = await result.json()
  assert.equal(answer.accountDraft.user.active, false)
  assert.equal(answer.cards[0].value, 3)
  assert.equal(answer.assistant.memory, 'off')
  assert.equal(fake.writes(), 0)
  assert.equal(modelCalls, 2)
  const stale = await post('admin/users', { id: staff.id, revision: 'outdated', user: answer.accountDraft.user })
  assert.equal(stale.status, 409)
  assert.equal(fake.writes(), 0)
  const saved = await post('admin/users', { id: staff.id, revision: staff.revision, user: answer.accountDraft.user })
  assert.equal(saved.status, 200)
  assert.equal(fake.writes(), 1)
  fake.setActor(staff)
  const forbidden = await post('admin/users', { id: staff.id, user: answer.accountDraft.user })
  assert.equal(forbidden.status, 403)
  assert.equal((await (await ask()).json()).accountDraft, undefined)
  assert.equal(modelCalls, 3)
})

test('OpenAI Responses uses function_call_output and unknown functions cannot execute', async () => {
  const fake = fakeAuth()
  const tools = createAccountTools(fake.auth, async () => dataset, admin, token)
  let calls = 0
  const chat = openai('test-only', 'test-model', async (_, init) => {
    const body = JSON.parse(String(init?.body)); calls++
    assert.equal(body.store, false)
    if (calls === 1) return Response.json({ object: 'response', output: [
      { type: 'function_call', call_id: 'call-1', name: 'account_get', arguments: '{"username":"staff-demo"}' },
      { type: 'function_call', call_id: 'call-2', name: 'execute_sql', arguments: '{}' },
    ] })
    const outputs = body.input.filter((item: { type: string }) => item.type === 'function_call_output')
    assert.equal(JSON.parse(outputs[0].output).username, staff.username)
    assert.match(JSON.parse(outputs[1].output).error, /Unknown tool/)
    return Response.json({ object: 'response', output: [{ type: 'message', content: [{ type: 'output_text', text: final }] }] })
  })
  const reply = await chat.accounts('ตรวจบัญชี staff-demo', tools)
  assert.equal(reply.title, 'บัญชี')
  assert.equal(calls, 2)
  assert.equal(fake.writes(), 0)
})
