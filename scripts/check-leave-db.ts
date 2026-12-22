import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { attendanceSql } from '../packages/attendance/postgres.ts'
import { connectLeave } from '../apps/api/features/leave/postgres.ts'
import { LeaveError, leaveReport, prepareLeave } from '../apps/api/features/leave/service.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import type { Role } from '../packages/contracts/auth.ts'

const url = new URL(process.env.DATABASE_URL ?? '')
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('Leave DB check requires local PostgreSQL')
const name = 'senizens_leave_test_' + randomUUID().replaceAll('-', '')
const admin = attendanceSql(url.href)
let created = false, fixture: ReturnType<typeof attendanceSql> | undefined, leave: ReturnType<typeof connectLeave> | undefined
const make = (role: Role, department?: string, employee?: string) => profile({ _id: 'fixture-' + role + (department ?? ''), username: role, name: 'Fixture', role, department, employee, active: true, revision: 'test', passwordHash: 'fixture' })
const employee = make('employee', 'A', 'T900'), manager = make('manager', 'A'), outsider = make('manager', 'B'), hr = make('hr')
const status = (code: number) => (error: unknown) => error instanceof LeaveError && error.status === code
try {
  await admin`CREATE DATABASE ${admin(name)}`; created = true
  url.pathname = '/' + name
  fixture = attendanceSql(url.href)
  await fixture.file(new URL('../packages/attendance/schema.sql', import.meta.url))
  await fixture`INSERT INTO attendance.imports(batch_id) VALUES ('fixture')`
  await fixture`INSERT INTO attendance.active_import(slot,batch_id) VALUES (1,'fixture')`
  await fixture`INSERT INTO attendance.employees(batch_id,seq,employee_id,full_name,department) VALUES ('fixture',1,'T900','Synthetic','A')`
  await fixture`INSERT INTO attendance.leave_requests(batch_id,seq,employee_id,raw_code,leave_type,starts_on,ends_on,status) VALUES ('fixture',1,'T900','T900','ลากิจ','2026-11-01','2026-11-01','อนุมัติ')`
  leave = connectLeave(url.href)
  const data = { startsOn: '2026-11-30', endsOn: '2026-12-02', type: 'พักร้อน' }
  const draft = prepareLeave(await leave.read('2026-11'), employee, data)
  const payload = { ...data, batch: draft.batch }
  const results = await Promise.allSettled([leave.submit(employee, payload), leave.submit(employee, payload)])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const pending = leaveReport(await leave.read('2026-11'), hr, { source: 'request' }).rows[0]
  await assert.rejects(leave.decide(hr, { id: pending.id, decision: 'approved' }), status(403))
  await assert.rejects(leave.decide(outsider, { id: pending.id, decision: 'approved' }), status(403))
  const reviewed = await leave.decide(manager, { id: pending.id, decision: 'approved' })
  assert.equal(reviewed.stage, 'hr'); assert.equal(reviewed.state, 'pending')
  assert.ok(reviewed.managerAt)
  assert.equal(leaveReport(await leave.read('2026-12'), hr, {}).summary.approvedDays, 0)
  await assert.rejects(leave.decide(manager, { id: pending.id, decision: 'approved' }), status(403))
  assert.equal((await leave.decide(hr, { id: pending.id, decision: 'approved' })).state, 'approved')
  await leave.close(); leave = connectLeave(url.href)
  assert.equal(leaveReport(await leave.read('2026-12'), employee, {}).summary.approvedDays, 2)
  await assert.rejects(leave.decide(employee, { id: pending.id, decision: 'cancelled' }), status(409))
  const cancelled = await leave.submit(employee, { startsOn: '2026-12-10', endsOn: '2026-12-10', type: 'ลากิจ', batch: draft.batch })
  assert.equal((await leave.decide(employee, { id: cancelled.id, decision: 'cancelled' })).state, 'cancelled')
  const rejected = await leave.submit(employee, { startsOn: '2026-12-11', endsOn: '2026-12-11', type: 'ลากิจ', batch: draft.batch })
  await leave.decide(manager, { id: rejected.id, decision: 'approved' })
  assert.equal((await leave.decide(hr, { id: rejected.id, decision: 'rejected', note: 'Fixture rejection' })).state, 'rejected')
  const [original] = await fixture`SELECT count(*)::int AS count FROM attendance.leave_requests`
  assert.equal(original.count, 1)
  await fixture`INSERT INTO attendance.imports(batch_id) VALUES ('next-batch')`
  await fixture`INSERT INTO attendance.employees(batch_id,seq,employee_id,full_name,department) VALUES ('next-batch',1,'T900','Synthetic','A')`
  await fixture`UPDATE attendance.active_import SET batch_id = 'next-batch' WHERE slot = 1`
  assert.equal(leaveReport(await leave.read('2026-12'), employee, { source: 'request' }).summary.approvedDays, 2)
  await assert.rejects(leave.submit(employee, payload), status(409))
  console.log('PASS: PostgreSQL two-stage approval, cross-month report, concurrent overlap prevention, rejection, cancellation, restart persistence, unchanged imported leave')
} catch (error) {
  console.error('Leave integration failed:', error instanceof LeaveError ? error.message : (error as { code?: string }).code ?? (error instanceof Error ? error.name : 'unknown'))
  process.exitCode = 1
} finally {
  await Promise.all([leave?.close(), fixture?.end({ timeout: 5 })])
  if (created) await admin`DROP DATABASE ${admin(name)}`
  await admin.end({ timeout: 5 })
}
