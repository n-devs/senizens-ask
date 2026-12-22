import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { app } from '../apps/api/server.ts'
import { superadminInput } from '../apps/api/features/auth/bootstrap.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import { createAccountTools } from '../apps/api/features/accounts/tools.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import { canEditUser, type Role, type UserProfile } from '../packages/contracts/auth.ts'
import { defaults } from '../packages/contracts/config.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'

const env = {
  SUPERADMIN_USERNAME: 'Root-Demo', SUPERADMIN_NAME: 'Synthetic root',
  SUPERADMIN_EMAIL: 'example@example.test', SUPERADMIN_PASSWORD: 'synthetic test passphrase',
}
const root = profile({ _id: 'root', username: 'root-demo', name: 'Synthetic root', email: env.SUPERADMIN_EMAIL,
  role: 'superadmin', active: true, revision: 'v1', passwordHash: 'secret hash' })
const make = (id: string, role: Role) => profile({ _id: id, username: id, name: id, role, active: true, revision: 'v1', passwordHash: 'secret hash' })
const admin = make('admin', 'admin')
const peer = make('peer', 'admin')
const staff = make('staff', 'hr')
const db = loadDataset('docs')

test('bootstrap settings are opt-in, validate every field and never include a secret in errors', () => {
  assert.equal(superadminInput({}), undefined)
  assert.equal(superadminInput({ SUPERADMIN_USERNAME: '', SUPERADMIN_PASSWORD: '' }), undefined)
  const user = superadminInput(env)!
  assert.equal(user.role, 'superadmin')
  assert.equal(user.username, 'root-demo')
  assert.equal(user.email, env.SUPERADMIN_EMAIL)
  assert.throws(() => superadminInput({ ...env, SUPERADMIN_EMAIL: 'bad' }), /Invalid SUPERADMIN/)
  assert.throws(() => superadminInput({ ...env, SUPERADMIN_PASSWORD: 'short' }), /Invalid SUPERADMIN/)
  assert.throws(() => superadminInput({ SUPERADMIN_USERNAME: 'root-demo' }), /Invalid SUPERADMIN/)
})

test('superadmin alone manages admins, cannot create another root or disable/demote own root', () => {
  assert.equal(canEditUser(root, undefined, 'admin'), true)
  assert.equal(canEditUser(root, admin, 'hr', false), true)
  assert.equal(canEditUser(root, root, 'superadmin', true), true)
  assert.equal(canEditUser(root, root, 'superadmin', false), false)
  assert.equal(canEditUser(root, root, 'admin'), false)
  assert.equal(canEditUser(root, undefined, 'superadmin'), false)
  assert.equal(canEditUser(admin, root, 'superadmin'), false)
  assert.equal(canEditUser(admin, peer, 'admin'), false)
  assert.equal(canEditUser(admin, undefined, 'admin'), false)
  assert.equal(canEditUser(admin, admin, 'admin'), true)
  assert.equal(canEditUser(admin, staff, 'hr'), true)
})

test('system config and root account are protected by API and root is excluded from external agent tools', async t => {
  let requester: UserProfile = admin
  let writes = 0, configWrites = 0
  const auth: AuthService = {
    authenticate: async () => requester,
    login: async () => null,
    logout: async () => {},
    list: async () => [root, admin, peer, staff],
    save: async (input, id) => { writes++; return { ...staff, ...input, id: id ?? 'new' } },
    close: async () => {},
  }
  const server = app(db, 'dist', async () => defaults, {}, undefined, undefined, auth, false, async (key, value) => {
    configWrites++
    return { ...defaults, [key]: value }
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close())
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  const get = (route: string) => fetch(base + route)
  const post = (route: string, data: object) => fetch(base + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  const modify = (target: UserProfile, role = target.role, active = true) => post('admin/users', {
    id: target.id, revision: target.revision, user: { username: target.username, name: target.name, role, active },
  })
  assert.equal((await get('system/config')).status, 403)
  assert.equal((await post('system/config', { key: 'aiChat', value: false })).status, 403)
  const visible = await (await get('admin/users')).json()
  assert.ok(!visible.users.some((user: UserProfile) => user.role === 'superadmin'))
  assert.equal((await modify(root)).status, 403)
  assert.equal((await modify(peer)).status, 403)
  assert.equal((await modify(staff, 'admin')).status, 403)
  assert.equal(writes, 0)
  requester = root
  assert.equal((await get('system/config')).status, 200)
  assert.equal((await post('system/config', { key: 'SUPERADMIN_PASSWORD', value: 'bad' })).status, 400)
  assert.equal((await post('system/config', { key: 'aiChat', value: 'false' })).status, 400)
  assert.equal((await post('system/config', { key: 'aiChat', value: false })).status, 200)
  assert.equal(configWrites, 1)
  assert.equal((await modify(root, 'superadmin', false)).status, 403)
  assert.equal((await modify(admin, 'admin', false)).status, 200)
  assert.equal(writes, 1)
  assert.equal((await get('analysis')).status, 403)
  const tools = createAccountTools(auth, async () => db, root, 'synthetic')
  const stats = await tools.execute('account_summary', '{}') as { total: number }
  assert.equal(stats.total, 3)
  assert.doesNotMatch(JSON.stringify(stats), /root-demo|example@example.test|secret hash/)
  assert.deepEqual(await tools.execute('account_get', '{"username":"root-demo"}'), { error: 'Account not found' })
})
