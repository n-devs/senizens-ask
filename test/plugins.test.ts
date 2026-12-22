import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { app } from '../apps/api/server.ts'
import { memoryPlugins } from '../apps/api/features/plugins/service.ts'
import { pluginTools } from '../apps/api/features/plugins/agent.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import type { Role, UserProfile } from '../packages/contracts/auth.ts'
import { defaults } from '../packages/contracts/config.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'
import { pluginManifest, pluginManifests } from '../packages/contracts/plugins.ts'
import { roles } from '../packages/contracts/auth.ts'
import { permissionOptions } from '../apps/web/features/plugins/permissions.ts'

const make = (id: string, role: Role) => profile({
  _id: id, username: id, name: id, role, active: true, revision: 'v1', passwordHash: 'test-only',
})
const root = make('root', 'superadmin')
const admin = make('admin', 'admin')
const peer = make('peer', 'admin')
const hr = make('hr', 'hr')
const manager = { ...make('manager', 'manager'), department: 'ครัว' }
const db = loadDataset('docs')

test('plugin lifecycle is per user; only Super Admin may grant or revoke roles', async () => {
  const plugins = memoryPlugins()
  assert.equal(await plugins.canUse(admin, 'account-manager'), true)
  assert.equal(await plugins.canUse(hr, 'account-manager'), false)
  assert.equal(await plugins.update(hr, 'account-manager', 'install'), false)
  assert.equal(await plugins.update(admin, 'account-manager', 'disable'), true)
  assert.equal(await plugins.canUse(admin, 'account-manager'), false)
  assert.equal(await plugins.canUse(peer, 'account-manager'), true)
  assert.equal(await plugins.update(admin, 'account-manager', 'enable'), true)
  assert.equal(await plugins.update(admin, 'account-manager', 'uninstall'), true)
  assert.equal(await plugins.update(admin, 'account-manager', 'enable'), false)
  assert.equal(await plugins.update(admin, 'account-manager', 'install'), true)
  assert.equal(await plugins.setRoles(admin, 'account-manager', ['admin']), false)
  assert.equal(await plugins.setRoles(root, 'account-manager', ['hr']), true)
  assert.equal(await plugins.canUse(hr, 'account-manager'), true)
  assert.equal(await plugins.setRoles(root, 'account-manager', ['invalid']), false)
  assert.equal(await plugins.setRoles(root, 'account-manager', ['hr', 'hr']), false)
  assert.equal(await plugins.setRoles(root, 'account-manager', ['superadmin']), true)
  assert.equal(await plugins.canUse(admin, 'account-manager'), false)
  assert.equal(await plugins.update(admin, 'account-manager', 'enable'), false)
  assert.equal(await plugins.canUse(root, 'account-manager'), true)
  assert.equal(await plugins.setRoles(root, 'account-manager', ['superadmin', 'admin']), true)
  assert.equal(await plugins.canUse(admin, 'account-manager'), true)
})

test('Super Admin may grant and revoke every role for every plugin', async () => {
  const plugins = memoryPlugins()
  const catalog = await plugins.catalog(root, true)
  assert.deepEqual(catalog.map(plugin => plugin.id), pluginManifests.map(plugin => plugin.id))
  // The removed OT Analyst plugin is no longer listed anywhere.
  assert.equal(pluginManifest('attendance-analyst'), undefined)
  assert.equal(catalog.some(plugin => plugin.id.startsWith('attendance-analyst')), false)
  for (const plugin of await plugins.policies(root) ?? []) {
    const options = permissionOptions(plugin, plugin.allowedRoles)
    assert.deepEqual(options.map(item => item.role), [...roles])
    assert.ok(options.every(item => item.checked === plugin.allowedRoles.includes(item.role)))
    assert.equal(await plugins.setRoles(root, plugin.id, [...roles]), true)
    assert.ok((await plugins.policies(root))!.find(item => item.id === plugin.id)!.allowedRoles.every(role => roles.includes(role)))
    for (const role of roles) assert.equal(await plugins.canUse(make('test-' + role, role), plugin.id), true)
    assert.equal(await plugins.setRoles(root, plugin.id, []), true)
    for (const role of roles) assert.equal(await plugins.canUse(make('test-' + role, role), plugin.id), false)
  }
  assert.equal(await plugins.setRoles(root, 'postgres-ui', ['superadmin', 'employee']), true)
  const employee = make('employee', 'employee')
  assert.ok((await plugins.catalog(employee)).some(plugin => plugin.id === 'postgres-ui' && plugin.enabled))
  assert.equal(await plugins.setRoles(root, 'account-manager', ['superadmin']), true)
  const account = (await plugins.policies(root))!.find(plugin => plugin.id === 'account-manager')!
  assert.deepEqual(permissionOptions(account, account.allowedRoles).filter(item => item.checked).map(item => item.role), ['superadmin'])
  assert.equal(await plugins.canUse(admin, 'account-manager'), false)
  assert.equal(await plugins.setRoles(root, 'account-manager', ['superadmin', 'admin']), true)
  assert.equal(await plugins.canUse(admin, 'account-manager'), true)
  assert.equal((await plugins.policies(admin)), undefined)
})

test('agent mounts only selected and enabled tools and rechecks permission during execution', async () => {
  let requester = root
  const auth: AuthService = {
    authenticate: async () => requester, login: async () => null, logout: async () => {},
    list: async () => [root, admin, hr], save: async () => hr, close: async () => {},
  }
  const plugins = memoryPlugins()
  const tools = await pluginTools(plugins, auth, async () => db, async () => defaults, root, 'synthetic', 'system-settings')
  assert.deepEqual(tools.definitions?.map(tool => tool.name), ['system_config_read'])
  assert.deepEqual(await tools.execute('account_summary', '{}'), { error: 'Tool unavailable' })
  const config = await tools.execute('system_config_read', '{}')
  assert.equal((config as typeof defaults).aiChat, defaults.aiChat)
  await plugins.update(root, 'system-settings', 'disable')
  assert.deepEqual(await tools.execute('system_config_read', '{}'), { error: 'Plugin disabled' })
  assert.equal((await pluginTools(plugins, auth, async () => db, async () => defaults, root, 'synthetic')).definitions?.some(tool => tool.name === 'system_config_read'), false)
  requester = admin
  assert.deepEqual(await tools.execute('system_config_read', '{}'), { error: 'Access denied' })
})

test('direct HTTP access cannot bypass disabled plugins or role policies', async t => {
  let requester: UserProfile = admin
  const auth: AuthService = {
    authenticate: async () => requester, login: async () => null, logout: async () => {},
    list: async () => [admin, hr], save: async () => hr, close: async () => {},
  }
  const plugins = memoryPlugins()
  const server = app(db, 'dist', async () => defaults, {}, undefined, undefined, auth, false, undefined, plugins)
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
  assert.equal((await get('admin/users')).status, 200)
  const catalog = await (await get('plugins')).json()
  assert.deepEqual(catalog.plugins.map((plugin: { id: string }) => plugin.id), ['account-manager', 'skill-system', 'knowledge-base'])
  // Knowledge management is authorized (503 only because this server has no ChromaDB).
  assert.equal((await get('knowledge')).status, 503)
  assert.equal((await post('plugins/state', { id: 'account-manager', action: 'disable' })).status, 200)
  assert.equal((await get('admin/users')).status, 403)
  const question = { question: 'account summary', context: { month: db.catalog.months.at(-1) }, plugin: 'account-manager' }
  assert.equal((await post('ask', question)).status, 403)
  assert.equal((await post('plugins/policy', { id: 'account-manager', roles: ['admin'] })).status, 403)
  requester = root
  assert.equal((await get('admin/users')).status, 200)
  assert.equal((await post('plugins/state', { id: 'system-settings', action: 'disable' })).status, 200)
  assert.equal((await get('system/config')).status, 403)
  assert.equal((await post('plugins/policy', { id: 'system-settings', roles: ['superadmin'] })).status, 200)
  requester = hr
  assert.equal((await post('ask', question)).status, 403)
  // The removed OT Analyst plugin id is rejected outright; the analysis feed
  // stays role-gated (executive/hr only) without any plugin.
  assert.equal((await post('plugins/state', { id: 'attendance-analyst', action: 'disable' })).status, 400)
  assert.equal((await get('analysis')).status, 200)
  assert.equal((await post('ask', { question: 'OT', context: question.context, plugin: 'attendance-analyst' })).status, 403)
  assert.equal((await post('plugins/state', { id: 'time-attendance', action: 'disable' })).status, 200)
  assert.equal((await post('plugins/state', { id: 'roster-management', action: 'disable' })).status, 200)
    assert.equal((await post('plugins/state', { id: 'leave-management', action: 'disable' })).status, 200)
  // HR keeps the deterministic OT calculator without any plugin: the catalog
  // stays role-scoped to the full dataset.
  assert.equal((await post('ask', { question: 'OT', context: question.context })).status, 200)
  const scoped = await (await get('catalog')).json()
  assert.ok(scoped.departments.length > 0)
  assert.deepEqual(scoped.activePlugins, ['knowledge-base'])
  assert.equal((await post('plugins/state', { id: 'knowledge-base', action: 'disable' })).status, 200)
  assert.equal((await get('knowledge')).status, 403)
  assert.equal((await post('knowledge/search', { query: 'OT', role: 'hr' })).status, 403)
  // Managers' agents read the knowledge base but cannot manage it.
  requester = manager
  assert.equal((await get('knowledge')).status, 403)
  assert.equal((await post('knowledge/delete', { id: 'a'.repeat(24) })).status, 403)
})
