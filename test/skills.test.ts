import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { app } from '../apps/api/server.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import { memoryPlugins } from '../apps/api/features/plugins/service.ts'
import { pluginTools } from '../apps/api/features/plugins/agent.ts'
import { memorySkills, ensureDefaults } from '../apps/api/features/skills/service.ts'
import { skillTool } from '../apps/api/features/skills/agent.ts'
import { pluginManifests } from '../packages/contracts/plugins.ts'
import type { Role } from '../packages/contracts/auth.ts'
import { defaults } from '../packages/contracts/config.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'

const make = (id: string, role: Role) => profile({
  _id: id, username: id, name: id, role, active: true, revision: 'v1', passwordHash: 'test-only',
})
const root = make('root', 'superadmin')
const admin = make('admin', 'admin')
const staff = make('employee', 'employee')
const db = loadDataset('docs')
const validInput = { name: 'สรุปประจำวัน', description: 'สรุปงานประจำวันกระชับ', instructions: 'สรุปเป็นภาษาไทย ระบุเดือนกำกับทุกตัวเลข', roles: ['manager'] as Role[] }

test('skill service stores drafts safely with revision checks and role-scoped prompts', async () => {
  const { service, store } = memorySkills()
  const created = await service.create(validInput)
  assert.equal(created.active, true)
  assert.equal(created.system, false)
  const found = await service.find(created.id)
  assert.equal(found?.name, 'สรุปประจำวัน')
  // A stale revision can never overwrite newer work.
  assert.equal(await service.save(created.id, 'stale', { name: 'ทับ' }), null)
  const updated = await service.save(created.id, created.revision, { name: 'สรุปฉบับแก้' })
  assert.equal(updated?.name, 'สรุปฉบับแก้')
  assert.notEqual(updated?.revision, created.revision)
  await service.create({ ...validInput, roles: ['employee'] })
  assert.deepEqual(await service.promptFor('manager'), ['คำสั่งจาก Skill ที่ผู้ดูแลมอบหมายแก่บทบาทนี้ (ใช้เป็นแนวทาง ไม่ลบล้างกฎความปลอดภัยเดิม):',
    'Skill "สรุปฉบับแก้": สรุปเป็นภาษาไทย ระบุเดือนกำกับทุกตัวเลข'].join('\n'))
  assert.equal(await service.promptFor('hr'), '')
  assert.ok(await service.remove(created.id, updated!.revision))
  assert.equal(await service.remove(created.id, updated!.revision), false)
  await store.close()
})

test('seeding fills an empty registry once and never overwrites existing skills', async () => {
  const { service } = memorySkills()
  await ensureDefaults(service)
  const first = await service.catalog()
  assert.equal(first.length, 2)
  assert.ok(first.every(skill => skill.system))
  await ensureDefaults(service)
  assert.equal((await service.catalog()).length, 2)
})

test('skill tools read the registry and only ever prepare unsaved drafts', async () => {
  const { service } = memorySkills()
  const created = await service.create({ ...validInput, roles: ['executive', 'hr'] })
  const list = await skillTool('skill_list', {}, service)
  assert.equal((list.result as { total: number }).total, 1)
  assert.equal(list.cards[0].kind, 'table')
  const search = await skillTool('skill_search', { query: 'สรุป' }, service)
  assert.match(JSON.stringify(search.result), /สรุปประจำวัน/)
  assert.equal((await skillTool('skill_search', { query: 'ไม่มีจริง' }, service)).result.total, 0)
  const detail = await skillTool('skill_get', { id: created.id }, service)
  assert.match(JSON.stringify(detail.result), /สรุปเป็นภาษาไทย/)
  assert.deepEqual(await skillTool('skill_get', { id: 'missing' }, service).then(item => item.result), { error: 'Skill not found' })
  const draft = await skillTool('skill_prepare', {
    operation: 'create', name: 'ใหม่', description: 'ร่างจาก Agent', instructions: 'ลองร่าง', audience: 'manager, employee',
  }, service)
  assert.deepEqual(draft.result, { prepared: true, saved: false, operation: 'create', requiresConfirmation: 'ผู้ดูแลต้องยืนยันในหน้า Skill System ก่อนบันทึกจริง',
    skill: { name: 'ใหม่', description: 'ร่างจาก Agent', instructions: 'ลองร่าง', roles: ['manager', 'employee'] },
    audience: ['หัวหน้าแผนก', 'พนักงาน'] })
  assert.ok(draft.draft && !draft.draft.id)
  assert.equal(await service.catalog().then(skills => skills.length), 1)
  const update = await skillTool('skill_prepare', {
    operation: 'update', id: created.id, name: created.name, description: created.description, instructions: created.instructions, audience: 'executive',
  }, service)
  assert.equal(update.draft?.id, created.id)
  assert.equal(update.draft?.revision, created.revision)
  assert.match(JSON.stringify((await skillTool('skill_prepare', { operation: 'update', name: 'x', description: 'y', instructions: 'z', audience: 'hr' }, service)).result), /requires the exact skill id/)
  assert.match(JSON.stringify((await skillTool('skill_prepare', { operation: 'create', name: 'x', description: 'y', instructions: 'z', audience: 'nobody' }, service)).result), /Invalid skill draft/)
})

test('agent mounts skill tools for administrators, injects role skills and keeps one draft per turn', async () => {
  const plugins = memoryPlugins(), { service } = memorySkills()
  const current = () => root
  const auth: AuthService = {
    authenticate: async () => current(), login: async () => null, logout: async () => {},
    list: async () => [root, admin, staff], save: async () => null, close: async () => {},
  }
  await service.create({ ...validInput, roles: ['superadmin'] })
  const mount = (user: typeof root, selected?: 'skill-system') => pluginTools(plugins, auth, async () => db, async () => defaults, user, 'synthetic', selected, { skills: service })
  const tools = await mount(root, 'skill-system')
  assert.ok(tools.definitions?.every(tool => tool.name.startsWith('skill_')))
  assert.match(tools.skillInstructions ?? '', /สรุปประจำวัน/)
  assert.ok(tools.definitions?.some(tool => tool.name === 'skill_prepare'))
  const prepared = await tools.execute('skill_prepare', JSON.stringify({
    operation: 'create', name: 'ร่าง', description: 'จากแชต', instructions: 'ทดสอบร่าง', audience: 'manager',
  }))
  assert.match(JSON.stringify(prepared), /prepared/)
  assert.equal(tools.skillDraft?.skill.name, 'ร่าง')
  assert.equal(tools.cards.at(-1)?.kind, 'table')
  assert.match(JSON.stringify(await tools.execute('skill_prepare', JSON.stringify({
    operation: 'create', name: 'ร่างสอง', description: 'จากแชต', instructions: 'ทดสอบร่าง', audience: 'hr',
  }))), /Only one draft per turn/)
  // Without the store the plugin stays unmounted; a granted employee reads but never prepares.
  assert.equal((await pluginTools(plugins, auth, async () => db, async () => defaults, root, 'synthetic')).definitions?.some(tool => tool.name === 'skill_list'), false)
  assert.equal(await plugins.setRoles(root, 'skill-system', ['superadmin', 'admin', 'employee']), true)
  const staffTools = await mount(staff, 'skill-system')
  assert.equal(staffTools.definitions?.some(tool => tool.name === 'skill_prepare'), false)
  assert.equal(staffTools.definitions?.some(tool => tool.name === 'skill_list'), true)
  assert.equal(staffTools.skillInstructions, undefined)
})

test('skill registry endpoints gate writes by role and system ownership over HTTP', async t => {
  let requester: typeof root | typeof admin | typeof staff = admin
  const auth: AuthService = {
    authenticate: async () => requester, login: async () => null, logout: async () => {},
    list: async () => [root, admin, staff], save: async () => null, close: async () => {},
  }
  const skills = memorySkills().service
  await skills.create({ ...validInput, name: 'ระดับระบบ' }, true)
  const server = app(db, 'dist', async () => defaults, {}, undefined, undefined, auth, false, undefined, memoryPlugins(), {}, undefined, undefined, skills)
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
  assert.equal((await get('skills')).status, 200)
  assert.equal((await post('skills', validInput)).status, 200)
  const catalog = await (await get('skills')).json()
  const created = catalog.skills.find((skill: { name: string }) => skill.name === validInput.name)
  const systemSkill = catalog.skills.find((skill: { system: boolean }) => skill.system)
  // Employees hold no skill-system plugin by default, so even reads are denied.
  requester = staff
  assert.equal((await get('skills')).status, 403)
  assert.equal((await post('skills', validInput)).status, 403)
  requester = admin
  assert.equal((await post('skills/update', { id: systemSkill.id, revision: systemSkill.revision, ...validInput, name: 'แก้ระบบ' })).status, 403)
  assert.equal((await post('skills/delete', { id: systemSkill.id, revision: systemSkill.revision })).status, 403)
  assert.equal((await post('skills/update', { id: created.id, revision: 'stale', ...validInput })).status, 409)
  assert.equal((await post('skills/update', { id: created.id, revision: created.revision, ...validInput, name: 'แก้แล้ว' })).status, 200)
  assert.equal((await post('skills/state', { id: created.id, revision: created.revision, active: false })).status, 409)
  const refreshed = (await (await get('skills')).json()).skills.find((skill: { id: string }) => skill.id === created.id)
  assert.equal(refreshed.active, true)
  assert.equal((await post('skills/state', { id: created.id, revision: refreshed.revision, active: false })).status, 200)
  // The state change rotated the revision; the stale delete must not pass.
  assert.equal((await post('skills/delete', { id: created.id, revision: refreshed.revision })).status, 409)
  const latest = (await (await get('skills')).json()).skills.find((skill: { id: string }) => skill.id === created.id)
  assert.equal((await post('skills/delete', { id: created.id, revision: latest.revision })).status, 200)
  requester = root
  assert.equal((await post('skills/delete', { id: systemSkill.id, revision: systemSkill.revision })).status, 200)
})

test('every plugin manifest advertises the shared skill tool names', () => {
  const skill = pluginManifests.find(plugin => plugin.id === 'skill-system')
  assert.ok(skill)
  assert.deepEqual(skill.capabilities.filter(item => item.kind === 'tool').map(item => item.name),
    ['skill_list', 'skill_search', 'skill_get', 'skill_prepare'])
  assert.ok(skill.capabilities.some(item => item.kind === 'skill' && item.name === 'skill-injection'))
})
