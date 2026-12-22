import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { calculate } from '../packages/attendance/calculate.ts'
import type { Dataset, Employee } from '../packages/attendance/model.ts'
import { timeAttendanceReport, timeAttendanceScope, TimeAttendanceError } from '../apps/api/features/time-attendance/service.ts'
import { app } from '../apps/api/server.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import { memoryPlugins } from '../apps/api/features/plugins/service.ts'
import { pluginTools } from '../apps/api/features/plugins/agent.ts'
import { openai, zaiBase } from '../apps/api/features/assistant/openai.ts'
import { defaults } from '../packages/contracts/config.ts'
import type { Role, UserProfile } from '../packages/contracts/auth.ts'

const stamp = (value: string) => Date.parse(value + 'Z') / 1000
const person = (department: string, roster: [string, 'D' | 'N' | 'M' | 'OFF'][], scans: string[]): Employee =>
  ({ department, roster: new Map(roster), punches: scans.map(stamp) })
const employees = new Map<string, Employee>([
  ['T100', person('Ward-A', [
    ['2026-10-31', 'N'], ['2026-11-01', 'OFF'], ['2026-11-02', 'D'], ['2026-11-03', 'D'],
    ['2026-11-04', 'D'], ['2026-11-05', 'OFF'], ['2026-11-06', 'D'], ['2026-11-07', 'D'],
    ['2026-11-08', 'D'], ['2026-11-10', 'D'],
  ], [
    '2026-10-31T19:05:00', '2026-10-31T19:05:30', '2026-11-01T07:01:00',
    '2026-11-02T07:12:00', '2026-11-02T18:50:00', '2026-11-03T07:00:00',
    '2026-11-04T07:00:00', '2026-11-04T07:05:00', '2026-11-04T19:00:00',
    '2026-11-05T07:00:00', '2026-11-05T19:00:00', '2026-11-07T07:00:00', '2026-11-07T19:00:00',
  ])],
  ['T200', person('Ward-B', [['2026-11-09', 'M']], ['2026-11-09T08:00:00', '2026-11-09T17:00:00'])],
  ['T300', person('Ward-A', [['2026-11-02', 'D']], ['2026-11-02T07:00:00', '2026-11-02T19:00:00'])],
])
const leaves = [{ id: 'T100', start: '2026-11-06', end: '2026-11-07' }]
const db: Dataset = { employees, leaves, records: calculate(employees, leaves).records,
  catalog: { months: ['2026-10', '2026-11'], departments: ['Ward-A', 'Ward-B'], sources: [], issues: [] } }
const make = (role: Role, department?: string, employee?: string) => profile({
  _id: role, username: role, name: role, role, active: true, revision: 'one', passwordHash: 'synthetic-test', department, employee,
})
const root = make('superadmin'), admin = make('admin'), staff = make('employee', 'Ward-A', 'T100'), manager = make('manager', 'Ward-A')
const month = '2026-11'
const authFor = (get: () => UserProfile | null): AuthService => ({
  authenticate: async () => get(), list: async () => [], login: async () => null, logout: async () => {}, save: async () => null, close: async () => {},
})

test('time attendance preserves shift start date, removes duplicates and flags ambiguous or missing scans instead of claiming absence', () => {
  const overnight = timeAttendanceReport(db, staff, { month: '2026-10' }).rows[0]
  assert.equal(overnight.date, '2026-10-31')
  assert.equal(overnight.exit, '2026-11-01T07:01:00')
  assert.equal(overnight.scanCount, 2)
  assert.equal(overnight.lateMinutes, 5)
  assert.equal(overnight.status, 'late')
  const report = timeAttendanceReport(db, staff, { month })
  const row = (date: string) => report.rows.find(item => item.date === date)!
  assert.equal(row('2026-11-01').status, 'off')
  assert.equal(row('2026-11-01').scanCount, 0)
  assert.equal(row('2026-11-02').status, 'late-early')
  assert.equal(row('2026-11-02').lateMinutes, 12)
  assert.equal(row('2026-11-02').earlyMinutes, 10)
  assert.equal(row('2026-11-02').elapsedMinutes, 698)
  assert.equal(row('2026-11-03').status, 'review')
  assert.equal(row('2026-11-03').exit, null)
  assert.equal(row('2026-11-04').status, 'review')
  assert.equal(row('2026-11-04').entry, null)
  assert.equal(row('2026-11-05').status, 'off-work')
  assert.equal(row('2026-11-05').otHours, 11)
  assert.equal(row('2026-11-06').status, 'leave')
  assert.equal(row('2026-11-07').status, 'review')
  assert.equal(row('2026-11-07').approvedLeave, true)
  assert.equal(row('2026-11-08').status, 'no-scan')
  assert.equal(row('2026-11-10').status, 'not-covered')
  assert.equal(report.summary.late, 1)
  assert.equal(report.summary.early, 1)
  assert.equal(report.summary.exceptions, 5)
  assert.deepEqual(timeAttendanceReport(db, staff, { month, limit: 1, offset: 2 }).summary, report.summary)
})

test('time attendance calendar and department views aggregate every filtered row before pagination and honor role scope', () => {
  const report = timeAttendanceReport(db, manager, { month, limit: 1, offset: 2 })
  assert.equal(report.rows.length, 1)
  assert.equal(report.daily.reduce((sum, day) => sum + day.total, 0), report.total)
  assert.deepEqual(report.departments.map(item => item.department), ['Ward-A'])
  const second = report.daily.find(item => item.date === '2026-11-02')!
  assert.equal(second.total, 2)
  assert.equal(second.summary.counts['late-early'], 1)
  assert.equal(second.summary.counts.present, 1)
  const staffReport = timeAttendanceReport(db, staff, { month, exceptions: true, limit: 1 })
  assert.equal(staffReport.daily.reduce((sum, item) => sum + item.summary.exceptions, 0), staffReport.total)
  assert.equal(staffReport.daily.find(item => item.date === '2026-11-02')?.total, 1)
  assert.equal(staffReport.departments[0].summary.people, 1)
  assert.doesNotMatch(JSON.stringify(staffReport), /T200|T300|Ward-B/)
  const filtered = timeAttendanceReport(db, root, { month, department: 'Ward-B', date: '2026-11-09' })
  assert.deepEqual(filtered.daily.map(item => item.date), ['2026-11-09'])
  assert.deepEqual(filtered.departments.map(item => item.department), ['Ward-B'])
})

test('time attendance scope, date validation, exception filters and pagination cannot expose other departments', () => {
  assert.deepEqual(timeAttendanceScope(db, staff).employees.map(item => item.id), ['T100'])
  assert.deepEqual(timeAttendanceScope(db, manager).employees.map(item => item.id), ['T100', 'T300'])
  assert.equal(timeAttendanceScope(db, root).employees.length, 3)
  assert.throws(() => timeAttendanceReport(db, staff, { month, employee: 'T200' }), (error: unknown) => error instanceof TimeAttendanceError && error.status === 403)
  assert.throws(() => timeAttendanceReport(db, manager, { month, department: 'Ward-B' }), (error: unknown) => error instanceof TimeAttendanceError && error.status === 403)
  for (const query of [{ month, date: '2026-11-31' }, { month, status: 'absent' }, { month, limit: 101 }, { month, user: 'root' }])
    assert.throws(() => timeAttendanceReport(db, root, query), (error: unknown) => error instanceof TimeAttendanceError && error.status === 400)
  const onlyExceptions = timeAttendanceReport(db, staff, { month, exceptions: true })
  assert.equal(onlyExceptions.total, 5)
  assert.ok(onlyExceptions.rows.every(item => ['late', 'early', 'late-early', 'review', 'no-scan'].includes(item.status)))
  assert.equal(timeAttendanceReport(db, manager, { month, date: '2026-11-02', status: 'present' }).rows[0].id, 'T300')
})

test('time attendance handles a tied overnight exit and next shift entry without double-counting one scan', () => {
  const personData = person('Ward-A', [['2026-11-01', 'N'], ['2026-11-02', 'D']],
    ['2026-11-01T19:00:00', '2026-11-02T07:00:00', '2026-11-02T19:00:00'])
  const source = { ...db, employees: new Map([['T100', personData]]), records: [], leaves: [] }
  const rows = timeAttendanceReport(source, staff, { month }).rows
  assert.equal(rows.reduce((sum, item) => sum + item.scanCount, 0), 3)
  assert.ok(rows.every(item => item.status === 'review'))
})

test('time attendance endpoints and real backend tool execution honor plugin grants and current role independently from OT Analyst', async t => {
  let current: UserProfile | null = null
  const plugins = memoryPlugins(), auth = authFor(() => current)
  let rounds = 0
  const chat = openai('synthetic-test-key', 'glm-test', async (_, input) => {
    const request = JSON.parse(String(input?.body))
    rounds++
    assert.equal(request.tools.length, 5)
    assert.ok(request.tools.every((item: { function: { name: string } }) => item.function.name.startsWith('time_attendance_')))
    if (rounds === 1) return Response.json({ choices: [{ message: { content: null, tool_calls: [
      { id: 'test', type: 'function', function: { name: 'time_attendance_summary', arguments: JSON.stringify({ month }) } },
    ] } }] })
    const toolResult = JSON.parse(request.messages.find((item: { role: string }) => item.role === 'tool').content)
    assert.equal(toolResult.late, 1)
    assert.doesNotMatch(JSON.stringify(request.messages), /T200|Ward-B/)
    return Response.json({ choices: [{ message: { content: '{"title":"Attendance","summary":"Verified summary","cards":[],"suggestions":[]}' } }] })
  }, zaiBase)
  const server = app(db, 'dist', async () => defaults, { chat }, undefined, undefined, auth, false, undefined, plugins)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  const get = (path: string) => fetch(base + path)
  const post = (path: string, body: object) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  assert.equal((await get('time-attendance')).status, 401)
  current = admin
  assert.equal((await get('time-attendance')).status, 403)
  current = root
  assert.equal((await post('plugins/policy', { id: 'time-attendance', roles: ['superadmin', 'admin', 'manager', 'employee'] })).status, 200)
  current = admin
  assert.equal((await get('time-attendance')).status, 200)
  current = staff
  const scope = await (await get('time-attendance')).json()
  assert.deepEqual(scope.employees.map((item: { id: string }) => item.id), ['T100'])
  assert.equal((await post('time-attendance/report', { month, employee: 'T200' })).status, 403)
  assert.equal((await post('time-attendance/report', { month, limit: 1000 })).status, 400)
  const report = await (await post('time-attendance/report', { month })).json()
  assert.equal(report.total, 9)
  assert.doesNotMatch(JSON.stringify(report), /T200|T300|Ward-B/)
  const response = await post('ask', { question: 'Attendance summary', context: { month }, plugin: 'time-attendance' })
  assert.equal(response.status, 200)
  const answer = await response.json()
  assert.equal(answer.summary, 'Verified summary')
  assert.ok(answer.cards.some((card: { kind: string }) => card.kind === 'bar'))
  assert.equal(rounds, 2)
  const tools = await pluginTools(plugins, auth, async () => db, async () => defaults, staff, 'synthetic', 'time-attendance')
  assert.doesNotMatch(JSON.stringify(await tools.execute('time_attendance_employee', JSON.stringify({ month, employee: 'T100' }))), /T200|T300/)
  assert.deepEqual(await tools.execute('time_attendance_employee', JSON.stringify({ month, employee: 'T200' })), { error: 'Access denied' })
  await plugins.update(staff, 'time-attendance', 'disable')
  assert.deepEqual(await tools.execute('time_attendance_summary', '{}'), { error: 'Plugin disabled' })
  assert.equal((await get('time-attendance')).status, 403)
  assert.equal((await post('ask', { question: 'Attendance summary', context: { month }, plugin: 'time-attendance' })).status, 403)
})
