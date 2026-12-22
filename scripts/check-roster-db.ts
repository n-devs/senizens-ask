import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { attendanceSql } from '../packages/attendance/postgres.ts'
import { connectRoster } from '../apps/api/features/roster/postgres.ts'
import { prepareRoster, rosterMatrix, rosterQueue, RosterError } from '../apps/api/features/roster/service.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import type { Role } from '../packages/contracts/auth.ts'

// This integration test never writes to the application's attendance database.
// Use a new, uniquely named scratch DB on local development PostgreSQL only.
const url = new URL(process.env.DATABASE_URL ?? '')
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('Roster DB check requires local PostgreSQL')
const name = 'senizens_roster_test_' + randomUUID().replaceAll('-', '')
const admin = attendanceSql(url.href)
let created = false, fixture: ReturnType<typeof attendanceSql> | undefined, roster: ReturnType<typeof connectRoster> | undefined
const manager = profile({ _id: 'fixture-manager', username: 'fixture-manager', name: 'Fixture', role: 'manager', department: 'Fixture A', active: true, revision: 'test', passwordHash: 'fixture' })
const make = (role: Role) => profile({ _id: 'fixture-' + role, username: 'fixture-' + role, name: 'Fixture', role, active: true, revision: 'test', passwordHash: 'fixture' })
const hr = make('hr'), month = '2026-11', day = month + '-02'
const expectError = (code: number) => (error: unknown) => error instanceof RosterError && error.status === code
try {
  await admin`CREATE DATABASE ${admin(name)}`; created = true
  url.pathname = '/' + name
  fixture = attendanceSql(url.href)
  await fixture.file(new URL('../packages/attendance/schema.sql', import.meta.url))
  await fixture`INSERT INTO attendance.imports(batch_id) VALUES ('fixture')`
  await fixture`INSERT INTO attendance.active_import(slot,batch_id) VALUES (1,'fixture')`
  await fixture`INSERT INTO attendance.employees(batch_id,seq,employee_id,full_name,department) VALUES ('fixture',1,'T900','Synthetic','Fixture A'),('fixture',2,'T901','Synthetic','Fixture B')`
  await fixture`INSERT INTO attendance.roster(batch_id,seq,employee_id,work_date,shift) VALUES ('fixture',1,'T900',${day}::date,'D'),('fixture',2,'T901',${day}::date,'M')`
  roster = connectRoster(url.href)
  const { department: _, ...draft } = prepareRoster(await roster.read(month), manager, { employee: 'T900', date: day, shift: 'N', reason: 'Synthetic check' })
  const attempts = await Promise.allSettled([roster.submit(manager, draft), roster.submit(manager, draft)])
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1)
  const rejected = attempts.find(result => result.status === 'rejected'); assert.ok(rejected && expectError(409)(rejected.reason))
  const pending = rosterQueue(await roster.read(month), hr, { state: 'pending' }).requests[0]
  assert.equal(rosterMatrix(await roster.read(month), hr, { date: day }).employees[0].cells[0].shift, 'D')
  await assert.rejects(roster.decide(manager, { id: pending.id, decision: 'approved' }), expectError(403))
  assert.equal((await roster.decide(hr, { id: pending.id, decision: 'approved' })).state, 'approved')
  await roster.close(); roster = connectRoster(url.href)
  assert.equal(rosterMatrix(await roster.read(month), hr, { date: day }).employees[0].cells[0].shift, 'N')
  const [original] = await fixture`SELECT shift FROM attendance.roster WHERE employee_id = 'T900'`
  assert.equal(original.shift, 'D')
  await assert.rejects(roster.decide(hr, { id: pending.id, decision: 'approved' }), expectError(409))
  const { department: _department, ...future } = prepareRoster(await roster.read('2026-12'), manager, { employee: 'T900', date: '2026-12-01', shift: 'M', reason: 'Synthetic future roster' })
  assert.equal(future.expected, null)
  const createdFuture = await roster.submit(manager, future)
  await roster.decide(hr, { id: createdFuture.id, decision: 'approved' })
  assert.equal(rosterMatrix(await roster.read('2026-12'), manager, { date: '2026-12-01' }).employees[0].cells[0].shift, 'M')
  console.log('PASS: real PostgreSQL schema, concurrent submissions, approval, persisted overlay, future roster, unchanged imported shifts')
} catch (error) {
  console.error('Roster integration failed:', error instanceof RosterError ? error.message : (error as { code?: string }).code ?? (error instanceof Error ? error.name : 'unknown'))
  process.exitCode = 1
} finally {
  await Promise.all([roster?.close(), fixture?.end({ timeout: 5 })])
  if (created) await admin`DROP DATABASE ${admin(name)}`
  await admin.end({ timeout: 5 })
}
