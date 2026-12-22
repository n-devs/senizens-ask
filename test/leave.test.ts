import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { profile } from '../apps/api/features/auth/policy.ts'
import type { Role, UserProfile } from '../packages/contracts/auth.ts'
import { checkLeaveDecision, importedState, leaveReport, leaveScope, prepareLeave, LeaveError, type LeaveSnapshot, type LeaveStore, type StoredLeave } from '../apps/api/features/leave/service.ts'
import { pluginTools } from '../apps/api/features/plugins/agent.ts'
import { memoryPlugins } from '../apps/api/features/plugins/service.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import { defaults } from '../packages/contracts/config.ts'
import { app } from '../apps/api/server.ts'
import { openai, zaiBase } from '../apps/api/features/assistant/openai.ts'
import type { Dataset } from '../packages/attendance/model.ts'

const month = '2026-11'
const user = (role: Role, id = role as string, department?: string, employee?: string) => profile({ _id: id, username: id, name: id, role, department, employee, active: true, revision: 'test', passwordHash: 'fixture' })
const staff = user('employee', 'staff', 'A', 'T001'), manager = user('manager', 'manager', 'A'), other = user('manager', 'other', 'B'), hr = user('hr'), root = user('superadmin')
const input = { startsOn: '2026-11-30', endsOn: '2026-12-02', type: 'พักร้อน' }
const record = (employee: string, department: string, id = randomUUID()): StoredLeave => ({ id, batch: 'fixture', employee, department, startsOn: '2026-11-01', endsOn: '2026-11-02', type: 'ลาป่วย', source: 'import', stage: 'complete', state: 'approved' })
const snapshot = (): LeaveSnapshot => ({ batch: 'fixture', month, months: [month], employees: new Map([['T001', 'A'], ['T002', 'B']]), records: [record('T001', 'A'), record('T001', 'A'), record('T002', 'B')] })
const status = (code: number) => (error: unknown) => error instanceof LeaveError && error.status === code
const db: Dataset = { employees: new Map(), records: [], leaves: [], catalog: { months: [month], departments: [], sources: [], issues: [] } }
const authFor = (get: () => UserProfile | null): AuthService => ({ authenticate: async () => get(), login: async () => null, logout: async () => {}, list: async () => [], save: async () => null, close: async () => {} })

test('leave filters and approved employee-days are role-scoped and count overlapping days once', () => {
  const snap = snapshot()
  assert.equal(leaveReport(snap, staff, {}).summary.approvedDays, 2)
  assert.equal(leaveReport(snap, root, {}).summary.approvedDays, 4)
  assert.deepEqual(leaveScope(snap, manager).employees.map(row => row.id), ['T001'])
  assert.throws(() => leaveReport(snap, staff, { employee: 'T002' }), status(403))
  assert.throws(() => leaveReport(snap, manager, { department: 'B' }), status(403))
  assert.throws(() => leaveReport(snap, hr, { date: '2026-11-31' }), status(400))
  assert.equal(importedState('อนุมัติ'), 'approved')
  assert.equal(importedState('unexpected'), 'unknown')
  snap.records.push({ ...record('T002', 'B'), startsOn: '2027-01-01', endsOn: '2027-03-01' })
  assert.ok(!leaveScope(snap, staff).months.includes('2027-02'))
  assert.ok(leaveScope(snap, hr).months.includes('2027-02'))
})

test('employee prepares own leave with cross-month overlap prevention and two-step role enforcement', () => {
  const snap = snapshot(), draft = prepareLeave(snap, staff, input)
  assert.equal(draft.days, 3)
  assert.throws(() => prepareLeave(snap, manager, input), status(403))
  assert.throws(() => prepareLeave(snap, staff, { ...input, endsOn: '2027-04-01' }), status(400))
  assert.throws(() => prepareLeave(snap, staff, { ...input, employee: 'T002' }), status(400))
  assert.throws(() => prepareLeave(snap, staff, { ...input, batch: 'stale' }, true), status(409))
  const row: StoredLeave = { ...draft, id: randomUUID(), source: 'request', state: 'pending', stage: 'manager', proposer: staff.id }
  snap.records.push(row)
  assert.throws(() => prepareLeave(snap, staff, { ...input, startsOn: '2026-12-01' }), status(409))
  assert.throws(() => checkLeaveDecision(snap, hr, row, 'approved'), status(403))
  assert.throws(() => checkLeaveDecision(snap, root, row, 'approved'), status(403))
  assert.throws(() => checkLeaveDecision(snap, other, row, 'approved'), status(403))
  assert.throws(() => checkLeaveDecision(snap, staff, row, 'approved'), status(403))
  checkLeaveDecision(snap, manager, row, 'approved')
  row.stage = 'hr'; row.managerReviewer = manager.id
  assert.equal(leaveReport(snap, hr, { stage: 'hr', source: 'request' }).total, 1)
  assert.equal(leaveReport(snap, hr, { stage: 'manager', source: 'request' }).total, 0)
  assert.throws(() => checkLeaveDecision(snap, manager, row, 'approved'), status(403))
  checkLeaveDecision(snap, hr, row, 'approved')
  checkLeaveDecision(snap, staff, row, 'cancelled')
  assert.equal(leaveReport(snap, staff, {}).summary.approvedDays, 2)
})

test('agent uses role-gated read tools without medical categories; only an employee can prepare an unsaved draft', async () => {
  const snap = snapshot()
  const store = { read: async () => snap, close: async () => {}, submit: async () => { throw Error('Must not write') }, decide: async () => { throw Error('Must not decide') } } satisfies LeaveStore
  let current = staff
  const plugins = memoryPlugins(), auth = authFor(() => current)
  const mount = () => pluginTools(plugins, auth, async () => db, async () => defaults, current, 'fixture', 'leave-management', { leave: store })
  const tools = await mount()
  assert.equal(tools.definitions?.length, 7)
  const list = JSON.stringify(await tools.execute('leave_list', '{}'))
  assert.doesNotMatch(list, /ลาป่วย|T002|reviewer|decisionNote/)
  assert.match(list, /T001/)
  assert.ok(tools.cards.length)
  assert.match(JSON.stringify(await tools.execute('leave_prepare_request', JSON.stringify(input))), /"submitted":false/)
  assert.equal(tools.leaveDraft?.employee, 'T001')
  assert.equal(tools.leaveUsed, true)
  assert.equal(snap.records.length, 3)
  await plugins.update(staff, 'leave-management', 'disable')
  assert.deepEqual(await tools.execute('leave_summary', '{}'), { error: 'Plugin disabled' })
  current = manager
  assert.equal((await mount()).definitions?.length, 6)
})

test('leave API rejects unauthenticated, disabled and out-of-scope requests', async t => {
  let current: UserProfile | null = null
  const plugins = memoryPlugins()
  const store = { read: async () => snapshot(), close: async () => {}, submit: async () => { throw new LeaveError(403, 'Denied') }, decide: async () => { throw new LeaveError(403, 'Denied') } } satisfies LeaveStore
  const server = app(db, '.', async () => defaults, {}, undefined, undefined, authFor(() => current), false, undefined, plugins, {}, undefined, store)
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { server.close() })
  const addr = server.address() as { port: number }, base = 'http://127.0.0.1:' + addr.port + '/api/leave'
  const request = (body: unknown) => fetch(base + '/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  assert.equal((await fetch(base)).status, 401)
  current = staff
  assert.equal((await fetch(base)).status, 200)
  assert.equal((await request({ employee: 'T002' })).status, 403)
  await plugins.update(staff, 'leave-management', 'disable')
  assert.equal((await request({})).status, 403)
})

test('selected Leave plugin calls its real backend tool via the Z.ai SDK path and returns a server-owned draft', async t => {
  const snap = snapshot(), plugins = memoryPlugins(), auth = authFor(() => staff)
  const store = { read: async () => snap, close: async () => {}, submit: async () => { throw Error('Draft must not write') }, decide: async () => { throw Error('Draft must not decide') } } satisfies LeaveStore
  let rounds = 0
  const chat = openai('fixture-key', 'glm-test', async (_url, init) => {
    const body = JSON.parse(String(init?.body)); rounds++
    assert.ok(body.tools.every((tool: { function: { name: string } }) => tool.function.name.startsWith('leave_')))
    if (rounds === 1) return Response.json({ choices: [{ message: { content: null, tool_calls: [{ id: 'leave-draft', type: 'function', function: { name: 'leave_prepare_request', arguments: JSON.stringify(input) } }] } }] })
    assert.equal(JSON.parse(body.messages.find((item: { role: string }) => item.role === 'tool').content).submitted, false)
    return Response.json({ choices: [{ message: { content: '{"title":"Leave draft","summary":"Prepared for review","cards":[],"suggestions":[]}' } }] })
  }, zaiBase)
  const server = app(db, '.', async () => defaults, { chat }, undefined, undefined, auth, false, undefined, plugins, {}, undefined, store)
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close())
  const address = server.address() as { port: number }
  const response = await fetch('http://127.0.0.1:' + address.port + '/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Prepare leave application', context: { month }, plugin: 'leave-management' }) })
  assert.equal(response.status, 200)
  const answer = await response.json()
  assert.equal(answer.leaveDraft.employee, staff.employee)
  assert.equal(answer.leaveDraft.days, 3)
  assert.equal(answer.assistant.memory, 'off')
  assert.equal(rounds, 2); assert.equal(snap.records.length, 3)
})
