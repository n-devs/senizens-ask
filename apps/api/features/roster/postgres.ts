import { randomUUID } from 'node:crypto'
import type postgres from 'postgres'
import { activeBatch, attendanceSql } from '../../../../packages/attendance/postgres.ts'
import { canApproveRoster, canProposeRoster, type RosterShift } from '../../../../packages/contracts/roster.ts'
import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import { checkDecision, decisionInput, prepareRoster, publicRequest, rosterDays, rosterMonth, RosterError, type RosterSnapshot, type RosterStore, type StoredRequest } from './service.ts'

type SQL = postgres.Sql | postgres.TransactionSql
type RequestRow = { id: string; batch_id: string; employee_id: string; department: string; work_date: string; before_shift: RosterShift | null; after_shift: RosterShift;
  reason: string; state: StoredRequest['state']; proposer: string; reviewer: string | null; created_at: Date; decided_at: Date | null; decision_note: string | null }
function requestOf(row: RequestRow): StoredRequest {
  return { id: row.id, batch: row.batch_id, employee: row.employee_id, department: row.department, date: row.work_date,
    expected: row.before_shift, shift: row.after_shift, reason: row.reason, state: row.state, proposer: row.proposer, reviewer: row.reviewer,
    createdAt: new Date(row.created_at).toISOString(), decidedAt: row.decided_at ? new Date(row.decided_at).toISOString() : null, decisionNote: row.decision_note }
}
async function getRequests(sql: SQL, batch: string, from: string, through: string) {
  const rows = await sql<RequestRow[]>`SELECT id, batch_id, employee_id, department, work_date::text, before_shift, after_shift, reason,
    state, proposer, reviewer, created_at, decided_at, decision_note FROM senizens_roster.changes
    WHERE batch_id = ${batch} AND work_date BETWEEN ${from}::date AND ${through}::date ORDER BY seq`
  return rows.map(requestOf)
}
async function snapshot(sql: SQL, month?: string): Promise<RosterSnapshot> {
  const batch = await activeBatch(sql)
  if (!batch) throw new RosterError(503, 'ยังไม่มีชุดข้อมูล PostgreSQL ที่ใช้งาน')
  const months = (await sql<{ month: string }[]>`SELECT DISTINCT to_char(work_date, 'YYYY-MM') AS month FROM (
    SELECT work_date FROM attendance.roster WHERE batch_id = ${batch}
    UNION ALL SELECT work_date FROM senizens_roster.changes WHERE batch_id = ${batch}
  ) AS months ORDER BY month`).map(row => row.month)
  const selected = rosterMonth(month) ?? months.at(-1)
  if (!selected) throw new RosterError(503, 'ยังไม่มีตารางเวรที่นำเข้า')
  const days = rosterDays(selected), from = days[0], through = days.at(-1)!
  const [staff, shifts, leaves, requests] = await Promise.all([
    sql<{ employee_id: string; department: string }[]>`SELECT employee_id, department FROM attendance.employees WHERE batch_id = ${batch} ORDER BY employee_id`,
    sql<{ employee_id: string; date: string; shift: RosterShift }[]>`SELECT employee_id, work_date::text AS date, shift FROM attendance.roster
      WHERE batch_id = ${batch} AND work_date BETWEEN ${from}::date AND ${through}::date`,
    sql<{ id: string; start: string; end: string }[]>`SELECT DISTINCT employee_id AS id, starts_on::text AS start, ends_on::text AS end FROM attendance.leave_requests
      WHERE batch_id = ${batch} AND status = 'อนุมัติ' AND starts_on <= ${through}::date AND ends_on >= ${from}::date`,
    getRequests(sql, batch, from, through),
  ])
  const employees = new Map(staff.map(person => [person.employee_id, { department: person.department, roster: new Map<string, RosterShift>() }]))
  for (const row of shifts) employees.get(row.employee_id)?.roster.set(row.date, row.shift)
  // Only this plugin reads the overlay, in request sequence order. No imported row is updated.
  for (const row of requests) if (row.state === 'approved') employees.get(row.employee)?.roster.set(row.date, row.shift)
  return { batch, month: selected, months, employees, leaves, requests }
}

export function connectRoster(url = process.env.DATABASE_URL): RosterStore {
  const sql = attendanceSql(url)
  let schema: Promise<void> | undefined
  const ready = () => schema ??= sql.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(771205, 2)`
    await tx`CREATE SCHEMA IF NOT EXISTS senizens_roster`
    await tx`CREATE TABLE IF NOT EXISTS senizens_roster.changes (
      seq bigserial UNIQUE NOT NULL, id text PRIMARY KEY, batch_id text NOT NULL, employee_id text NOT NULL,
      department text NOT NULL, work_date date NOT NULL, before_shift text CHECK (before_shift IN ('D','N','M','OFF')),
      after_shift text NOT NULL CHECK (after_shift IN ('D','N','M','OFF')), reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
      state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected','cancelled')),
      proposer text NOT NULL, reviewer text, created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz, decision_note text,
      FOREIGN KEY (batch_id, employee_id) REFERENCES attendance.employees(batch_id, employee_id),
      CHECK (before_shift IS DISTINCT FROM after_shift),
      CHECK ((state = 'pending' AND reviewer IS NULL AND decided_at IS NULL) OR (state <> 'pending' AND reviewer IS NOT NULL AND decided_at IS NOT NULL)),
      CHECK (state NOT IN ('approved','rejected') OR proposer <> reviewer)
    )`
    await tx`CREATE UNIQUE INDEX IF NOT EXISTS roster_one_pending ON senizens_roster.changes(batch_id, employee_id, work_date) WHERE state = 'pending'`
    await tx`CREATE INDEX IF NOT EXISTS roster_batch_date ON senizens_roster.changes(batch_id, work_date, seq)`
  }).then(() => undefined).catch(error => { schema = undefined; throw error })
  async function read(month?: string) {
    await ready()
    return sql.begin('isolation level repeatable read read only', tx => snapshot(tx, month))
  }
  async function submit(user: UserProfile, input: unknown) {
    if (!canProposeRoster(user.role)) throw new RosterError(403, 'เฉพาะหัวหน้าแผนกส่งคำขอจัดเวรได้')
    const date = (input as { date?: unknown } | null)?.date
    const month = rosterMonth(typeof date === 'string' ? date.slice(0, 7) : null)
    await ready()
    return sql.begin(async tx => {
      // Serialize with import and every roster write; revalidate current value inside the transaction.
      await tx`SELECT pg_advisory_xact_lock(771205, 1)`
      const draft = prepareRoster(await snapshot(tx, month), user, input, true)
      const id = randomUUID()
      const [row] = await tx<RequestRow[]>`INSERT INTO senizens_roster.changes (id, batch_id, employee_id, department, work_date, before_shift, after_shift, reason, proposer)
        VALUES (${id}, ${draft.batch}, ${draft.employee}, ${draft.department}, ${draft.date}::date, ${draft.expected}, ${draft.shift}, ${draft.reason}, ${user.id})
        RETURNING id, batch_id, employee_id, department, work_date::text, before_shift, after_shift, reason, state, proposer, reviewer, created_at, decided_at, decision_note`
      return publicRequest(requestOf(row), user)
    })
  }
  async function decide(user: UserProfile, input: unknown) {
    const { id, decision, note } = decisionInput(input)
    if (decision === 'cancelled' ? !canProposeRoster(user.role) : !canApproveRoster(user.role)) throw new RosterError(403, 'ไม่มีสิทธิ์ดำเนินการคำขอ')
    await ready()
    return sql.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(771205, 1)`
      const [row] = await tx<RequestRow[]>`SELECT id, batch_id, employee_id, department, work_date::text, before_shift, after_shift,
        reason, state, proposer, reviewer, created_at, decided_at, decision_note FROM senizens_roster.changes WHERE id = ${id} FOR UPDATE`
      if (!row) throw new RosterError(404, 'ไม่พบคำขอ')
      const change = requestOf(row)
      checkDecision(await snapshot(tx, change.date.slice(0, 7)), user, change, decision)
      const [saved] = await tx<RequestRow[]>`UPDATE senizens_roster.changes SET state = ${decision}, reviewer = ${user.id}, decided_at = now(), decision_note = ${note || null}
        WHERE id = ${id} AND state = 'pending'
        RETURNING id, batch_id, employee_id, department, work_date::text, before_shift, after_shift, reason, state, proposer, reviewer, created_at, decided_at, decision_note`
      if (!saved) throw new RosterError(409, 'คำขอถูกดำเนินการไปแล้ว')
      return publicRequest(requestOf(saved), user)
    })
  }
  return { read, submit, decide, close: () => sql.end({ timeout: 5 }) }
}
