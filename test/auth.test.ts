import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { app } from '../apps/api/server.ts'
import { agentOwner, profile, scopedDataset } from '../apps/api/features/auth/policy.ts'
import { hashPassword, verifyPassword } from '../apps/api/features/auth/password.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'
import { defaults } from '../packages/contracts/config.ts'
import type { Role, UserProfile } from '../packages/contracts/auth.ts'
import { openai, zaiBase } from '../apps/api/features/assistant/openai.ts'

const db = loadDataset('docs')
const employee = db.records.find(row => row.date.startsWith('2026-11') && row.hours > 0)!.id
const department = db.employees.get(employee)!.department
const other = [...db.employees.keys()].find(id => db.employees.get(id)!.department !== department)!
function user(role: Role, id: string = role): UserProfile {
  return profile({ _id: id, username: id, name: id, role, active: true, revision: 'v1', passwordHash: 'private',
    ...(role === 'manager' || role === 'employee' ? { department } : {}), ...(role === 'employee' ? { employee } : {}) })
}

test('passwords are salted with a memory-hard hash and compared safely', async () => {
  const secret = 'a long test password 2026'
  const a = await hashPassword(secret)
  const b = await hashPassword(secret)
  assert.notEqual(a, b)
  assert.ok(!a.includes(secret))
  assert.equal(await verifyPassword(secret, a), true)
  assert.equal(await verifyPassword('wrong', a), false)
  assert.equal(await verifyPassword(secret), false)
  await assert.rejects(hashPassword('short'))
})

test('dataset scope and personal agent memory are isolated by user and policy revision', () => {
  assert.equal(scopedDataset(db, user('admin')).employees.size, 0)
  assert.equal(scopedDataset(db, user('executive')).employees.size, db.employees.size)
  assert.equal(scopedDataset(db, user('hr')).employees.size, db.employees.size)
  const manager = scopedDataset(db, user('manager'))
  assert.ok(manager.records.every(row => row.department === department))
  assert.ok(manager.leaves.every(row => manager.employees.has(row.id)))
  const staff = scopedDataset(db, user('employee'))
  assert.deepEqual([...staff.employees.keys()], [employee])
  assert.ok(staff.records.every(row => row.id === employee))
  assert.equal(staff.catalog.sources.length, 0)
  assert.notEqual(agentOwner(user('employee', 'same'), staff), agentOwner(user('employee', 'different'), staff))
  assert.notEqual(agentOwner(user('employee'), staff), agentOwner({ ...user('employee'), revision: 'v2' }, staff))
})

test('auth middleware denies unauthorized routes, pins employee scope and sends only authorized facts to AI', async t => {
  const users = ['admin', 'executive', 'hr', 'manager', 'employee'].map(role => user(role as Role))
  const sessions = new Map<string, UserProfile>()
  const auth: AuthService = {
    login: async (name, password) => {
      const account = users.find(u => u.username === name)
      if (!account || password !== 'test password') return null
      const token = randomBytes(32).toString('hex'); sessions.set(token, account); return { token, user: account }
    },
    authenticate: async token => sessions.get(token) ?? null,
    logout: async token => { sessions.delete(token) },
    list: async () => users,
    save: async () => null,
    close: async () => {},
  }
  let calls = 0
  const chat = openai('example.secret', 'glm-5.4', async (_, init) => {
    calls++
    const payload = JSON.parse(JSON.parse(String(init?.body)).messages[1].content)
    assert.equal(payload.agent.role, 'พนักงาน')
    assert.match(payload.agent.scope, new RegExp(employee))
    assert.equal(payload.facts.department, department)
    assert.doesNotMatch(JSON.stringify(payload), new RegExp(other))
    return Response.json({ choices: [{ message: { content: JSON.stringify({ title: 'AI', summary: 'Personal scope', cards: [{ kind: 'data', source: 'total-ot' }] }) } }] })
  }, zaiBase)
  const server = app(db, 'dist', async () => defaults, { chat }, undefined, undefined, auth)
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close())
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  const get = (route: string, cookie = '') => fetch(base + route, { headers: { cookie } })
  const post = (route: string, body: object, cookie = '') => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body) })
  assert.equal((await get('catalog')).status, 401)
  assert.equal((await post('ask', { question: 'OT', context: { month: '2026-11' } })).status, 401)
  assert.equal((await post('auth/login', { username: 'employee', password: 'wrong' })).status, 401)
  const loggedIn = await post('auth/login', { username: 'employee', password: 'test password' })
  assert.equal(loggedIn.status, 200)
  const setCookie = loggedIn.headers.get('set-cookie')!; assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /SameSite=Strict/)
  const cookie = setCookie.split(';')[0]
  const catalog = await (await get('catalog', cookie)).json()
  assert.equal(catalog.user.role, 'employee'); assert.deepEqual(catalog.departments, [department]); assert.equal(catalog.sources.length, 0)
  assert.equal((await get('admin/users', cookie)).status, 403)
  assert.equal((await get('analysis', cookie)).status, 403)
  assert.equal((await get('analysis/', cookie)).status, 403)
  assert.equal((await post('ask', { question: other + ' OT', context: { month: '2026-11' } }, cookie)).status, 403)
  assert.equal((await post('ask', { question: 'OT', context: { month: '2026-11', employee: other, department } }, cookie)).status, 403)
  const result = await post('ask', { question: 'สรุป OT', context: { month: '2026-11' }, role: 'executive' }, cookie)
  assert.equal(result.status, 200)
  const answer = await result.json(); assert.equal(answer.context.employee, employee); assert.equal(answer.assistant.chat, 'zai')
  assert.ok(answer.evidence.rows.every((r: string[]) => r[1] === employee)); assert.equal(calls, 1)
  assert.equal((await post('auth/logout', {}, cookie)).status, 200)
  assert.equal((await get('catalog', cookie)).status, 401)
  const admin = await post('auth/login', { username: 'admin', password: 'test password' })
  const adminCookie = admin.headers.get('set-cookie')!.split(';')[0]
  assert.equal((await get('admin/users', adminCookie)).status, 200)
  assert.equal((await get('analysis', adminCookie)).status, 403)
})
