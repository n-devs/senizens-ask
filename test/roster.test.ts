import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Dataset } from '../packages/attendance/model.ts'
import { calculate } from '../packages/attendance/calculate.ts'
import type { UserProfile, Role } from '../packages/contracts/auth.ts'
import { defaults } from '../packages/contracts/config.ts'
import { app } from '../apps/api/server.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import { memoryPlugins } from '../apps/api/features/plugins/service.ts'
import { pluginTools } from '../apps/api/features/plugins/agent.ts'
import { openai, zaiBase } from '../apps/api/features/assistant/openai.ts'
import { checkDecision, decisionInput, prepareRoster, publicRequest, rosterMatrix, rosterQueue, rosterReport, rosterScope, RosterError, type RosterSnapshot, type RosterStore, type StoredRequest } from '../apps/api/features/roster/service.ts'

const month = '2026-11', day = month + '-02'
const original: Dataset = { employees: new Map([
  ['T001', { department: 'Ward-A', roster: new Map([[day, 'D'], [month + '-03', 'OFF']]), punches: [] }],
  ['T002', { department: 'Ward-A', roster: new Map([[day, 'N']]), punches: [] }],
  ['T003', { department: 'Ward-B', roster: new Map([[day, 'M']]), punches: [] }],
]), leaves: [{ id: 'T002', start: day, end: day }], records: [], catalog: { months: [month], departments: ['Ward-A', 'Ward-B'], sources: [], issues: [] } }
original.records = calculate(original.employees, original.leaves).records
const make = (id: string, role: Role, department?: string, employee?: string) => profile({ _id: id, username: id, name: id, role, active: true, revision: 'one', passwordHash: 'test-only', department, employee })
const manager = make('manager', 'manager', 'Ward-A'), otherManager = make('other-manager', 'manager', 'Ward-A'), hr = make('hr', 'hr'), root = make('root', 'superadmin'), executive = make('exec', 'executive'), admin = make('admin', 'admin'), employee = make('employee', 'employee', 'Ward-A', 'T001')
const authFor = (get: () => UserProfile | null): AuthService => ({ authenticate: async () => get(), login: async () => null, logout: async () => {}, list: async () => [], save: async () => null, close: async () => {} })
const input = { employee: 'T001', date: day, shift: 'N', reason: 'Shift allocation test' } as const

function fakeRoster() {
  const requests: StoredRequest[] = []
  let batch = 'test-batch'
  async function read(selected = month): Promise<RosterSnapshot> {
    const employees = new Map([...original.employees].map(([id, staff]) => [id, { department: staff.department, roster: new Map(staff.roster) }]))
    const active = requests.filter(row => row.batch === batch && row.date.startsWith(selected + '-'))
    for (const row of active) if (row.state === 'approved') employees.get(row.employee)?.roster.set(row.date, row.shift)
    return { batch, month: selected, months: [...new Set([month, ...requests.map(row => row.date.slice(0, 7))])], employees, leaves: original.leaves, requests: active }
  }
  const store: RosterStore = {
    read, close: async () => {},
    async submit(user, value) {
      const date = (value as { date: string }).date
      const draft = prepareRoster(await read(date.slice(0, 7)), user, value, true)
      const row: StoredRequest = { ...draft, id: randomUUID(), state: 'pending', proposer: user.id, reviewer: null, createdAt: new Date().toISOString(), decidedAt: null, decisionNote: null }
      requests.push(row); return publicRequest(row, user)
    },
    async decide(user, value) {
      const { id, decision, note } = decisionInput(value)
      const row = requests.find(item => item.id === id)
      if (!row) throw new RosterError(404, 'Not found')
      checkDecision(await read(row.date.slice(0, 7)), user, row, decision)
      row.state = decision; row.reviewer = user.id; row.decidedAt = new Date().toISOString(); row.decisionNote = note
      return publicRequest(row, user)
    },
  }
  return { store, requests, changeBatch: () => { batch = 'new-batch' } }
}
const status = (code: number) => (error: unknown) => error instanceof RosterError && error.status === code

test('roster matrix, totals and conflict filters are scoped; missing days are not OFF', async () => {
  const { store } = fakeRoster(), snapshot = await store.read()
  assert.deepEqual(rosterScope(snapshot, employee).employees.map(row => row.id), ['T001'])
  assert.deepEqual(rosterScope(snapshot, manager).employees.map(row => row.id), ['T001', 'T002'])
  const matrix = rosterMatrix(snapshot, manager, { limit: 1 })
  assert.equal(matrix.total, 2); assert.equal(matrix.days.length, 30); assert.equal(matrix.employees.length, 1)
  assert.equal(matrix.employees[0].cells[0].shift, null)
  const report = rosterReport(snapshot, manager, { limit: 1 })
  assert.equal(report.summary.counts.OFF, 1); assert.equal(report.summary.missing, 57); assert.equal(report.summary.leaveConflicts, 1)
  assert.equal(report.summary.available.N, 0); assert.equal(report.rows.length, 1)
  assert.equal(rosterReport(snapshot, hr, { conflicts: true }).total, 1)
  assert.throws(() => rosterReport(snapshot, employee, { employee: 'T002' }), status(403))
  assert.throws(() => rosterReport(snapshot, manager, { department: 'Ward-B' }), status(403))
  assert.throws(() => rosterReport(snapshot, root, { date: '2026-11-31' }), status(400))
  assert.throws(() => rosterQueue(snapshot, employee, {}), status(403))
})

test('manager drafts and submits, independent approver publishes, source attendance is untouched', async () => {
  const { store, requests } = fakeRoster()
  const draft = prepareRoster(await store.read(), manager, input)
  assert.equal(draft.expected, 'D'); assert.equal(requests.length, 0)
  const { department: _, ...submitted } = draft
  await assert.rejects(store.submit(hr, submitted), status(403))
  await assert.rejects(store.submit(manager, { ...submitted, expected: 'M' }), status(409))
  const request = await store.submit(manager, submitted)
  assert.equal(request.state, 'pending'); assert.equal(request.canCancel, true)
  assert.equal(rosterReport(await store.read(), employee, { date: day }).rows[0].shift, 'D')
  assert.equal(rosterReport(await store.read(), employee, { date: day }).rows[0].pending, false)
  await assert.rejects(store.submit(manager, submitted), status(409))
  await assert.rejects(store.decide(manager, { id: request.id, decision: 'approved' }), status(403))
  await assert.rejects(store.decide(admin, { id: request.id, decision: 'approved' }), status(403))
  await assert.rejects(store.decide({ ...hr, id: manager.id }, { id: request.id, decision: 'approved' }), status(403))
  await assert.rejects(store.decide(otherManager, { id: request.id, decision: 'cancelled' }), status(403))
  const approved = await store.decide(executive, { id: request.id, decision: 'approved' })
  assert.equal(approved.state, 'approved')
  assert.equal(rosterReport(await store.read(), employee, { date: day }).rows[0].shift, 'N')
  assert.equal(original.employees.get('T001')!.roster.get(day), 'D')
  await assert.rejects(store.decide(hr, { id: request.id, decision: 'approved' }), status(409))
})

test('roster rejects leave conflicts, requires rejection reason, supports new dates and cancels pending changes without publishing', async () => {
  const { store, changeBatch } = fakeRoster(), snapshot = await store.read()
  assert.throws(() => prepareRoster(snapshot, manager, { ...input, employee: 'T003' }), status(403))
  assert.throws(() => prepareRoster(snapshot, manager, { ...input, employee: 'T002', shift: 'D' }), status(409))
  const { department: _, ...draft } = prepareRoster(await store.read('2026-12'), manager, { ...input, date: '2026-12-01' })
  assert.equal(draft.expected, null)
  const request = await store.submit(manager, draft)
  await assert.rejects(store.decide(hr, { id: request.id, decision: 'rejected' }), status(400))
  assert.equal((await store.decide(hr, { id: request.id, decision: 'rejected', note: 'Scheduling reason' })).state, 'rejected')
  const retry = await store.submit(manager, draft)
  assert.equal((await store.decide(manager, { id: retry.id, decision: 'cancelled' })).state, 'cancelled')
  const pending = await store.submit(manager, draft)
  changeBatch()
  await assert.rejects(store.decide(root, { id: pending.id, decision: 'approved' }), status(409))
  await assert.rejects(store.submit(manager, draft), status(409))
})

test('roster HTTP lifecycle and AI draft execute real handlers, enforce role and plugin grants', async t => {
  const { store, requests } = fakeRoster(), plugins = memoryPlugins()
  let actor: UserProfile | null = null, rounds = 0
  const auth = authFor(() => actor)
  const chat = openai('test-only-key', 'glm-test', async (_, init) => {
    const body = JSON.parse(String(init?.body)); rounds++
    assert.ok(body.tools.every((tool: { function: { name: string } }) => tool.function.name.startsWith('roster_')))
    if (rounds === 1) return Response.json({ choices: [{ message: { content: null, tool_calls: [{ id: 'draft', type: 'function', function: { name: 'roster_prepare_change', arguments: JSON.stringify(input) } }] } }] })
    assert.equal(JSON.parse(body.messages.find((message: { role: string }) => message.role === 'tool').content).submitted, false)
    return Response.json({ choices: [{ message: { content: '{"title":"Roster draft","summary":"Prepared for review","cards":[],"suggestions":[]}' } }] })
  }, zaiBase)
  const server = app(original, 'dist', async () => defaults, { chat }, undefined, undefined, auth, false, undefined, plugins, {}, store)
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close())
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  const post = (path: string, body: object) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  assert.equal((await fetch(base + 'roster')).status, 401)
  actor = admin; assert.equal((await fetch(base + 'roster')).status, 403)
  actor = employee; assert.equal((await post('roster/requests', { month })).status, 403)
  assert.equal((await post('roster/report', { month, employee: 'T003' })).status, 403)
  actor = manager
  await plugins.update(manager, 'time-attendance', 'disable')
  const answer = await (await post('ask', { question: 'Prepare shift change', context: { month }, plugin: 'roster-management' })).json()
  assert.equal(answer.rosterDraft.expected, 'D'); assert.equal(rounds, 2); assert.equal(requests.length, 0)
  const { department: _, ...draft } = answer.rosterDraft
  const submitted = await post('roster/submit', draft); assert.equal(submitted.status, 200); const change = await submitted.json()
  assert.equal((await post('roster/decide', { id: change.id, decision: 'approved' })).status, 403)
  actor = hr
  const approved = await post('roster/decide', { id: change.id, decision: 'approved' }); assert.equal(approved.status, 200)
  const published = await (await post('roster/matrix', { month, employee: 'T001', date: day })).json()
  assert.equal(published.employees[0].cells[0].shift, 'N')
  actor = employee
  const tools = await pluginTools(plugins, auth, async () => original, async () => defaults, employee, 'synthetic', 'roster-management', { roster: store })
  assert.equal(tools.definitions?.some(tool => tool.name === 'roster_prepare_change' || tool.name === 'roster_requests'), false)
  assert.deepEqual(await tools.execute('roster_employee', JSON.stringify({ employee: 'T003', month })), { error: 'Access denied' })
  await plugins.update(employee, 'roster-management', 'disable')
  assert.equal((await fetch(base + 'roster')).status, 403)
  assert.deepEqual(await tools.execute('roster_summary', '{}'), { error: 'Plugin disabled' })
})
