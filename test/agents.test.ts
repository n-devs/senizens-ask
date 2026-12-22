import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { app } from '../apps/api/server.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import { memoryPlugins } from '../apps/api/features/plugins/service.ts'
import { pluginTools } from '../apps/api/features/plugins/agent.ts'
import { memoryAgentBases, ensureDefaults, factoryBase } from '../apps/api/features/agents/service.ts'
import { memorySkills } from '../apps/api/features/skills/service.ts'
import { agentBaseTool } from '../apps/api/features/agents/agent.ts'
import { registeredTools } from '../apps/api/features/plugins/agent.ts'
import { agentContext } from '../apps/api/features/auth/policy.ts'
import { defaultAgentAccess } from '../packages/contracts/agent-base.ts'
import { roles, type Role } from '../packages/contracts/auth.ts'
import { defaults } from '../packages/contracts/config.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'

const make = (id: string, role: Role) => profile({
  _id: id, username: id, name: id, role, active: true, revision: 'v1', passwordHash: 'test-only',
})
const root = make('root', 'superadmin')
const admin = make('admin', 'admin')
const staff = make('employee', 'employee')
const db = loadDataset('docs')
const newBase = {
  persona: 'ผู้ช่วยหัวหน้าแผนกฉบับปรับปรุง เน้นตัวเลขกำลังคนจาก tool จริง',
  instructions: 'ทุกคำตอบต้องอ้างข้อมูลเวรและวันลาจาก tool ล่าสุด ระบุเดือนกำกับ และเตือนเมื่อ OT ใกล้เกินเกณฑ์',
  focus: ['กำลังคน', 'OT ของทีม', 'ใบสลับเวร'],
  tools: [], skills: [], knowledge: [],
}

test('factory access names real tools and seeds ship with per-position restrictions', async () => {
  const names = new Set(registeredTools.map(tool => tool.definition.name))
  for (const [role, access] of Object.entries(defaultAgentAccess)) {
    assert.ok(access.tools.every(tool => names.has(tool)), role + ': ' + access.tools.join(','))
  }
  assert.deepEqual(defaultAgentAccess.superadmin.tools, [])
  assert.ok(defaultAgentAccess.manager.tools.includes('roster_prepare_change'))
  assert.ok(!defaultAgentAccess.employee.tools.includes('roster_prepare_change'))
  const { service, ready } = memoryAgentBases()
  await ready
  const catalog = await service.catalog()
  for (const base of catalog) {
    const expected = defaultAgentAccess[base.role]
    assert.deepEqual(base.tools, expected.tools, base.role)
  }
})

test('startup refreshes factory access only for entries that were never customized', async () => {
  const registry = memoryAgentBases()
  await registry.ready
  const before = (await registry.service.baseFor('manager'))!
  // Simulate a legacy seed: factory text but empty access lists.
  const legacy = await registry.service.save('manager', before.revision, { ...factoryBase('manager'), tools: [], skills: [], knowledge: [] })
  await ensureDefaults(registry.service)
  assert.ok((await registry.service.baseFor('manager'))!.tools.length > 0)
  // A customized baseline (different text) keeps its empty access lists.
  const adminBase = (await registry.service.baseFor('admin'))!
  const edited = await registry.service.save('admin', adminBase.revision,
    { ...factoryBase('admin'), instructions: 'แนวทางเฉพาะขององค์กรนี้', tools: [], skills: [], knowledge: [] })
  await ensureDefaults(registry.service)
  const after = await registry.service.baseFor('admin')
  assert.equal(after?.instructions, edited!.instructions)
  assert.deepEqual(after?.tools, [])
  void legacy
})

test('base agent registry seeds every role and a save propagates to all agents of that role', async () => {
  const { service, ready } = memoryAgentBases()
  await ready
  const catalog = await service.catalog()
  assert.deepEqual(catalog.map(base => base.role), [...roles])
  assert.ok(catalog.every(base => base.system && base.persona && base.instructions && base.focus.length))
  const manager = catalog.find(base => base.role === 'manager')!
  // A stale revision can never overwrite newer work.
  assert.equal(await service.save('manager', 'stale', newBase), null)
  const updated = await service.save('manager', manager.revision, newBase)
  assert.equal(updated?.persona, newBase.persona)
  assert.notEqual(updated?.revision, manager.revision)
  // Propagation: the next reader — any agent of the role — sees the new baseline.
  assert.equal((await service.baseFor('manager'))?.instructions, newBase.instructions)
  assert.deepEqual(await service.baseFor('employee').then(base => base?.focus), factoryBase('employee').focus)
  // Restoring brings the factory template back and still rotates the revision.
  const restored = await service.restore('manager', updated!.revision)
  assert.equal(restored?.persona, factoryBase('manager').persona)
  assert.equal(await service.restore('manager', updated!.revision), null)
  // The factory baseline flows through agentContext even without the registry.
  assert.equal(agentContext(admin).instructions, factoryBase('admin').instructions)
})

test('base agent tools read the registry and only prepare unsaved drafts', async () => {
  const { service, ready } = memoryAgentBases()
  await ready
  const list = await agentBaseTool('agent_base_list', {}, service)
  assert.equal((list.result as { total: number }).total, roles.length)
  assert.equal(list.cards[0].kind, 'table')
  const detail = await agentBaseTool('agent_base_get', { role: 'manager' }, service)
  assert.match(JSON.stringify(detail.result), /instructions/)
  assert.deepEqual(await agentBaseTool('agent_base_get', { role: 'visitor' }, service).then(item => item.result), { error: 'Unknown role' })
  const update = await agentBaseTool('agent_base_prepare', {
    role: 'manager', operation: 'update', persona: newBase.persona, instructions: newBase.instructions, focus: 'กำลังคน, OT ของทีม',
  }, service)
  assert.match(JSON.stringify(update.result), /prepared.*saved.*false/)
  assert.equal(update.draft?.role, 'manager')
  assert.deepEqual(update.draft?.base.focus, ['กำลังคน', 'OT ของทีม'])
  assert.ok(update.draft?.revision)
  const reset = await agentBaseTool('agent_base_prepare', { role: 'manager', operation: 'reset' }, service)
  assert.equal(reset.draft?.operation, 'reset')
  assert.equal(reset.draft?.base.persona, factoryBase('manager').persona)
  // A reset draft carries the full factory baseline including its access.
  assert.deepEqual(reset.draft?.base.tools, factoryBase('manager').tools)
  const withAccess = await agentBaseTool('agent_base_prepare', {
    role: 'manager', operation: 'update', persona: newBase.persona, instructions: newBase.instructions, focus: 'กำลังคน',
    tools: 'knowledge_search, knowledge_list_documents', skills: 'skl-1, skl-2', knowledge: 'doc-9',
  }, service)
  assert.deepEqual(withAccess.draft?.base.tools, ['knowledge_search', 'knowledge_list_documents'])
  assert.deepEqual(withAccess.draft?.base.skills, ['skl-1', 'skl-2'])
  assert.deepEqual(withAccess.draft?.base.knowledge, ['doc-9'])
  assert.match(JSON.stringify((await agentBaseTool('agent_base_prepare', { role: 'manager', operation: 'update', persona: '', instructions: '', focus: 'ลึกลับ' }, service)).result), /Invalid base agent draft/)
})

test('agent tools mount base management for Super Admin and keep one draft per turn', async () => {
  const plugins = memoryPlugins(), base = memoryAgentBases(), { service } = base
  await base.ready
  const current = () => root
  const auth: AuthService = {
    authenticate: async () => current(), login: async () => null, logout: async () => {},
    list: async () => [root, admin, staff], save: async () => null, close: async () => {},
  }
  const mount = (user: typeof root, selected?: 'agent-system') => pluginTools(plugins, auth, async () => db, async () => defaults, user, 'synthetic', selected, { agents: service })
  const tools = await mount(root, 'agent-system')
  assert.ok(tools.definitions?.every(tool => tool.name.startsWith('agent_base_')))
  assert.ok(tools.definitions?.some(tool => tool.name === 'agent_base_prepare'))
  const prepared = await tools.execute('agent_base_prepare', JSON.stringify({
    role: 'manager', operation: 'update', persona: newBase.persona, instructions: newBase.instructions, focus: 'กำลังคน',
  }))
  assert.match(JSON.stringify(prepared), /prepared/)
  assert.equal(tools.agentDraft?.role, 'manager')
  assert.equal(tools.cards.at(-1)?.kind, 'table')
  assert.match(JSON.stringify(await tools.execute('agent_base_prepare', JSON.stringify({
    role: 'hr', operation: 'reset',
  }))), /Only one draft per turn/)
  // Without the store the plugin stays unmounted; a granted non-admin reads but never prepares.
  assert.equal((await pluginTools(plugins, auth, async () => db, async () => defaults, root, 'synthetic')).definitions?.some(tool => tool.name === 'agent_base_list'), false)
  assert.equal(await plugins.setRoles(root, 'agent-system', ['superadmin', 'employee']), true)
  // Granting a management plugin only takes effect once the position's base
  // whitelist includes the tool — plugin grants never widen a restricted base.
  const employeeBase = (await base.service.baseFor('employee'))!
  await base.service.save('employee', employeeBase.revision,
    { ...factoryBase('employee'), tools: [...employeeBase.tools, 'agent_base_list'] })
  const staffTools = await mount(staff, 'agent-system')
  assert.equal(staffTools.definitions?.some(tool => tool.name === 'agent_base_prepare'), false)
  assert.equal(staffTools.definitions?.some(tool => tool.name === 'agent_base_list'), true)
})

test('base agent access narrows tools, skills and knowledge without widening plugin grants', async () => {
  const plugins = memoryPlugins(), base = memoryAgentBases(), skillRepo = memorySkills()
  await base.ready
  const first = await skillRepo.service.create({ name: 'A', description: 'a', instructions: 'ทำตาม A เสมอ', roles: ['manager'] })
  await skillRepo.service.create({ name: 'B', description: 'b', instructions: 'ทำตาม B เสมอ', roles: ['manager'] })
  const saved = await base.service.save('manager', (await base.service.baseFor('manager'))!.revision,
    { ...factoryBase('manager'), tools: ['knowledge_search'], skills: [first.id], knowledge: ['doc-allowed'] })
  assert.ok(saved)
  const managerUser = { ...make('mgr', 'manager'), department: 'ครัว' }
  let requester = managerUser
  const auth: AuthService = {
    authenticate: async () => requester, login: async () => null, logout: async () => {},
    list: async () => [root, admin, staff], save: async () => null, close: async () => {},
  }
  // Managers need the knowledge plugin granted before the base whitelist applies.
  assert.equal(await plugins.setRoles(root, 'knowledge-base', ['superadmin', 'admin', 'executive', 'hr', 'manager']), true)
  const knowledge = { search: async () => [], list: async () => [] } as never
  const tools = await pluginTools(plugins, auth, async () => db, async () => defaults, managerUser, 'synthetic', undefined,
    { agents: base.service, skills: skillRepo.service, knowledge })
  // Only the whitelisted tool survives; other knowledge and account tools are unmounted.
  assert.deepEqual(tools.definitions?.map(tool => tool.name), ['knowledge_search'])
  assert.match(tools.skillInstructions ?? '', /ทำตาม A/)
  assert.doesNotMatch(tools.skillInstructions ?? '', /ทำตาม B/)
  assert.deepEqual(await tools.execute('knowledge_list_documents', '{}'), { error: 'Tool unavailable' })
  assert.ok(await base.service.save('manager', saved!.revision, { ...factoryBase('manager'), tools: [], skills: [], knowledge: [] }))
  const unrestricted = await pluginTools(plugins, auth, async () => db, async () => defaults, managerUser, 'synthetic', undefined,
    { agents: base.service, skills: skillRepo.service, knowledge: { search: async () => [{ doc: 'doc-allowed' }, { doc: 'doc-other' }], list: async () => [] } as never })
  // Empty access lists inherit the role's plugin permissions; the knowledge
  // whitelist is applied by ask routes and knowledge tools, not here.
  assert.ok(unrestricted.definitions?.some(tool => tool.name === 'knowledge_list_documents'))
  assert.match(unrestricted.skillInstructions ?? '', /ทำตาม A/)
  assert.match(unrestricted.skillInstructions ?? '', /ทำตาม B/)
})

test('base agent endpoints gate writes to Super Admin with revision checks over HTTP', async t => {
  let requester: typeof root | typeof admin | typeof staff = root
  const auth: AuthService = {
    authenticate: async () => requester, login: async () => null, logout: async () => {},
    list: async () => [root, admin, staff], save: async () => null, close: async () => {},
  }
  const registry = memoryAgentBases()
  await registry.ready
  const agents = registry.service
  const skills = memorySkills().service
  const server = app(db, 'dist', async () => defaults, {}, undefined, undefined, auth, false, undefined, memoryPlugins(), {}, undefined, undefined, skills, agents)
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
  const catalog = await (await get('agents')).json()
  const manager = catalog.agents.find((agent: { role: string }) => agent.role === 'manager')
  requester = staff
  assert.equal((await get('agents')).status, 403)
  assert.equal((await post('agents/update', { role: 'manager', revision: manager.revision, ...newBase })).status, 403)
  requester = admin
  assert.equal((await get('agents')).status, 403)
  assert.equal((await post('agents/update', { role: 'manager', revision: manager.revision, ...newBase })).status, 403)
  requester = root
  assert.equal((await post('agents/update', { role: 'visitor', revision: manager.revision, ...newBase })).status, 400)
  assert.equal((await post('agents/update', { role: 'manager', revision: 'stale', ...newBase })).status, 409)
  assert.equal((await post('agents/update', { role: 'manager', revision: manager.revision, ...newBase })).status, 200)
  const after = await (await get('agents')).json()
  const updated = after.agents.find((agent: { role: string }) => agent.role === 'manager')
  assert.equal(updated.instructions, newBase.instructions)
  assert.equal((await post('agents/reset', { role: 'manager', revision: updated.revision })).status, 200)
  const restored = (await (await get('agents')).json()).agents.find((agent: { role: string }) => agent.role === 'manager')
  assert.equal(restored.persona, factoryBase('manager').persona)
})
