import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { app } from '../apps/api/server.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import { memoryPlugins } from '../apps/api/features/plugins/service.ts'
import { pluginTools, registeredTools } from '../apps/api/features/plugins/agent.ts'
import { memoryInstructions } from '../apps/api/features/instructions/service.ts'
import { instructionTool } from '../apps/api/features/instructions/agent.ts'
import { accountAgent } from '../apps/api/features/assistant/account-agent.ts'
import { defaultInstructions, fallbackInstruction, safetyCore, safetyInstruction, type Instruction } from '../packages/contracts/instructions.ts'
import type OpenAI from 'openai'
import { type Role } from '../packages/contracts/auth.ts'
import { defaults } from '../packages/contracts/config.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'

const make = (id: string, role: Role) => profile({
  _id: id, username: id, name: id, role, active: true, revision: 'v1', passwordHash: 'test-only',
})
const root = make('root', 'superadmin')
const admin = make('admin', 'admin')
const staff = make('employee', 'employee')
const db = loadDataset('docs')
const rule = { title: 'กฎใหม่', body: 'ตอบคำถามเรื่องสวัสดิการด้วยระเบียบล่าสุดจากคลังความรู้เสมอ' }

test('instruction registry seeds factory rules and prompt reflects active rules only', async () => {
  const { service, ready } = memoryInstructions()
  await ready
  const catalog = await service.catalog()
  assert.equal(catalog.length, defaultInstructions.length)
  assert.ok(catalog.every(item => item.system && item.active))
  assert.match(await service.prompt(), /บทบาทและภาษา: คุณคือ Personal AI Agent/)
  const created = await service.create(rule)
  assert.match(await service.prompt(), new RegExp(rule.title))
  // A stale revision can never overwrite newer work.
  assert.equal(await service.save(created.id, 'stale', { body: 'ทับ' }), null)
  const updated = await service.save(created.id, created.revision, { active: false })
  assert.doesNotMatch(await service.prompt(), new RegExp(rule.title))
  assert.ok(await service.remove(created.id, updated!.revision))
  assert.equal(await service.remove(created.id, updated!.revision), false)
})

test('instruction tools read the rulebook and only prepare unsaved drafts', async () => {
  const { service, ready } = memoryInstructions()
  await ready
  const list = await instructionTool('instruction_list', {}, service)
  assert.equal((list.result as { total: number }).total, defaultInstructions.length)
  assert.equal(list.cards[0].kind, 'table')
  const first = (await service.catalog())[0]
  const detail = await instructionTool('instruction_get', { id: first.id }, service)
  assert.match(JSON.stringify(detail.result), new RegExp(first.title))
  assert.deepEqual(await instructionTool('instruction_get', { id: 'missing' }, service).then(item => item.result), { error: 'Instruction not found' })
  const draft = await instructionTool('instruction_prepare', { operation: 'create', title: rule.title, body: rule.body }, service)
  assert.match(JSON.stringify(draft.result), /prepared/)
  assert.ok(draft.draft && !draft.draft.id)
  assert.equal((await service.catalog()).length, defaultInstructions.length)
  const update = await instructionTool('instruction_prepare', {
    operation: 'update', id: first.id, title: first.title, body: 'ฉบับแก้ไข', ...{},
  }, service)
  assert.equal(update.draft?.id, first.id)
  assert.equal(update.draft?.revision, first.revision)
  assert.match(JSON.stringify((await instructionTool('instruction_prepare', { operation: 'create', title: '', body: '' }, service)).result), /Invalid instruction draft/)
  assert.match(JSON.stringify((await instructionTool('instruction_prepare', { operation: 'update', title: 'x', body: 'y' }, service)).result), /requires the exact instruction id/)
})

test('global instructions reach the agent system prompt while the safety core persists', async () => {
  const { service, ready } = memoryInstructions()
  await ready
  await service.create({ title: 'กฎเองของระบบ', body: 'เรียกกฎเองของระบบก่อนตอบทุกครั้ง' })
  const seen: string[] = []
  const capture = {
    chat: { completions: { create: async (payload: { messages: { content: string }[] }) => {
      seen.push(payload.messages[0].content)
      return { choices: [{ message: { content: '{"title":"ตอบ","summary":"สรุป","cards":[],"suggestions":[]}' } }] }
    } } },
  } as unknown as OpenAI
  const session = { definitions: [], execute: async () => ({}), cards: [], calls: 0, systemInstructions: await service.prompt() }
  const reply = await accountAgent(capture, 'glm-test', true, 'สวัสดี', session as never, text => text)
  assert.equal(reply.summary, 'สรุป')
  assert.match(seen[0], /กฎเองของระบบ/)
  assert.match(seen[0], /บทบาทและภาษา/)
  // The non-editable safety core is always present, even above custom rules.
  assert.match(seen[0], new RegExp(safetyInstruction.split('\n')[0].slice(0, 30)))
  // Without a registry the factory fallback rules apply instead.
  assert.match(fallbackInstruction, /Personal AI Agent/)
})

test('instruction tools mount for superadmin, stay read-only for others, and keep one draft per turn', async () => {
  const plugins = memoryPlugins(), { service, ready } = memoryInstructions()
  await ready
  let requester = root
  const auth: AuthService = {
    authenticate: async () => requester, login: async () => null, logout: async () => {},
    list: async () => [root, admin, staff], save: async () => null, close: async () => {},
  }
  const mount = (user: typeof root, selected?: 'instructions-system') => pluginTools(plugins, auth, async () => db, async () => defaults, user, 'synthetic', selected, { instructions: service })
  const tools = await mount(root, 'instructions-system')
  assert.ok(tools.definitions?.every(tool => tool.name.startsWith('instruction_')))
  assert.ok(tools.systemInstructions?.length)
  const prepared = await tools.execute('instruction_prepare', JSON.stringify({ operation: 'create', title: rule.title, body: rule.body }))
  assert.match(JSON.stringify(prepared), /prepared/)
  assert.equal(tools.instructionDraft?.instruction.title, rule.title)
  assert.equal(tools.cards.at(-1)?.kind, 'table')
  assert.match(JSON.stringify(await tools.execute('instruction_prepare', JSON.stringify({ operation: 'create', title: 'x', body: 'y' }))), /Only one draft per turn/)
  assert.equal((await pluginTools(plugins, auth, async () => db, async () => defaults, root, 'synthetic')).definitions?.some(tool => tool.name === 'instruction_list'), false)
  assert.equal(await plugins.setRoles(root, 'instructions-system', ['superadmin', 'employee']), true)
  requester = staff
  const staffTools = await mount(staff, 'instructions-system')
  assert.equal(staffTools.definitions?.some(tool => tool.name === 'instruction_prepare'), false)
  assert.equal(staffTools.definitions?.some(tool => tool.name === 'instruction_list'), true)
})

test('instruction endpoints gate writes to Super Admin with revision checks over HTTP', async t => {
  let requester: typeof root | typeof staff = root
  const auth: AuthService = {
    authenticate: async () => requester, login: async () => null, logout: async () => {},
    list: async () => [root, staff], save: async () => null, close: async () => {},
  }
  const registry = memoryInstructions()
  await registry.ready
  const server = app(db, 'dist', async () => defaults, {}, undefined, undefined, auth, false, undefined, memoryPlugins(), {}, undefined, undefined, undefined, undefined, registry.service)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  const get = (route: string) => fetch(base + route)
  const post = (route: string, body: object) => fetch(base + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const catalog = await (await get('instructions')).json() as { instructions: Instruction[] }
  // The safety core is never part of the editable registry.
  assert.equal(JSON.stringify(catalog.instructions).includes(safetyInstruction.split('\n')[2].slice(0, 20)), false)
  assert.equal((await post('instructions', rule)).status, 200)
  const after = await (await get('instructions')).json() as { instructions: Instruction[] }
  const created = after.instructions.find(item => item.title === rule.title)!
  requester = staff
  assert.equal((await get('instructions')).status, 403)
  assert.equal((await post('instructions/update', { id: created.id, revision: created.revision, ...rule, title: 'ทับ' })).status, 403)
  requester = root
  assert.equal((await post('instructions/update', { id: created.id, revision: 'stale', ...rule })).status, 409)
  assert.equal((await post('instructions/update', { id: created.id, revision: created.revision, ...rule, title: 'แก้แล้ว' })).status, 200)
  const refreshed = (await (await get('instructions')).json() as { instructions: Instruction[] }).instructions.find(item => item.id === created.id)!
  // The pre-update revision is stale for both state and delete.
  assert.equal((await post('instructions/state', { id: created.id, revision: created.revision, active: false })).status, 409)
  assert.equal((await post('instructions/delete', { id: created.id, revision: created.revision })).status, 409)
  assert.equal((await post('instructions/state', { id: created.id, revision: refreshed.revision, active: false })).status, 200)
  const latest = (await (await get('instructions')).json() as { instructions: Instruction[] }).instructions.find(item => item.id === created.id)!
  assert.equal((await post('instructions/delete', { id: created.id, revision: latest.revision })).status, 200)
})

test('every instruction tool name is registered and safety rules stay outside the registry', () => {
  const names = registeredTools.map(tool => tool.definition.name)
  for (const tool of ['instruction_list', 'instruction_get', 'instruction_prepare']) assert.ok(names.includes(tool))
  const bodies = defaultInstructions.map(item => item.body)
  assert.ok(safetyCore.every(line => !bodies.includes(line)))
})
