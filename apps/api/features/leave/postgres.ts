import { randomUUID } from 'node:crypto'
import type postgres from 'postgres'
import { activeBatch, attendanceSql } from '../../../../packages/attendance/postgres.ts'
import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import { checkLeaveDecision, importedState, leaveDecision, leaveMonth, prepareLeave, publicLeave, LeaveError, type LeaveSnapshot, type LeaveStore, type StoredLeave } from './service.ts'

type SQL = postgres.Sql | postgres.TransactionSql
type Row = { id: string; batch_id: string; employee_id: string; department: string; starts_on: string; ends_on: string; leave_type: string; state: StoredLeave['state']; proposer: string; reviewer: string | null; created_at: Date; decided_at: Date | null; decision_note: string | null; manager_reviewer: string | null; manager_at: Date | null }
const currentMonth = () => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', timeZone: 'Asia/Bangkok' }).formatToParts(new Date()).filter(p => p.type !== 'literal').map(p => p.value).join('-')
function requestOf(row: Row): StoredLeave {
  return { id: row.id, batch: row.batch_id, employee: row.employee_id, department: row.department, startsOn: row.starts_on, endsOn: row.ends_on,
    type: row.leave_type, state: row.state, source: 'request', proposer: row.proposer, reviewer: row.reviewer, managerReviewer: row.manager_reviewer,
    stage: row.state !== 'pending' ? 'complete' : row.manager_reviewer ? 'hr' : 'manager', managerAt: row.manager_at ? new Date(row.manager_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(), decidedAt: row.decided_at ? new Date(row.decided_at).toISOString() : null, decisionNote: row.decision_note }
}
async function snapshot(sql: SQL, month?: string): Promise<LeaveSnapshot> {
  const batch = await activeBatch(sql)
  if (!batch) throw new LeaveError(503, 'ยังไม่มีข้อมูลนำเข้า PostgreSQL')
  const [staff, imports, requests, months] = await Promise.all([
    sql<{ employee_id: string; department: string }[]>`SELECT employee_id, department FROM attendance.employees WHERE batch_id = ${batch} ORDER BY employee_id`,
    sql<{ employee_id: string; leave_type: string; starts_on: string; ends_on: string; status: string }[]>`SELECT DISTINCT employee_id, leave_type, starts_on::text, ends_on::text, status
      FROM attendance.leave_requests WHERE batch_id = ${batch} ORDER BY employee_id, starts_on, ends_on, leave_type, status`,
    sql<Row[]>`SELECT r.id, r.batch_id, r.employee_id, r.department, r.starts_on::text, r.ends_on::text, r.leave_type, r.state, r.proposer, r.reviewer, r.created_at, r.decided_at, r.decision_note, r.manager_reviewer, r.manager_at
      FROM senizens_leave.requests r JOIN attendance.employees e ON e.batch_id = ${batch} AND e.employee_id = r.employee_id AND e.department = r.department`,
    sql<{ month: string }[]>`SELECT DISTINCT to_char(work_date, 'YYYY-MM') AS month FROM attendance.roster WHERE batch_id = ${batch} ORDER BY month`,
  ])
  const employees = new Map(staff.map(row => [row.employee_id, row.department]))
  const records: StoredLeave[] = imports.filter(row => employees.has(row.employee_id)).map((row, index) => ({ id: 'import-' + index, batch, employee: row.employee_id,
    department: employees.get(row.employee_id)!, startsOn: row.starts_on, endsOn: row.ends_on, type: row.leave_type, state: importedState(row.status), source: 'import', stage: 'complete' }))
  records.push(...requests.map(requestOf).filter(row => employees.get(row.employee) === row.department))
  // Public import periods are shared. Private future leave months are added only in the role-scoped service.
  const periods = months.map(row => row.month)
  return { batch, month: leaveMonth(month) ?? periods.at(-1) ?? currentMonth(), months: periods, employees, records }
}
export function connectLeave(url = process.env.DATABASE_URL): LeaveStore {
  const sql = attendanceSql(url)
  let schema: Promise<void> | undefined
  const ready = () => schema ??= sql.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(771205, 3)`
    await tx`CREATE SCHEMA IF NOT EXISTS senizens_leave`
    await tx`CREATE TABLE IF NOT EXISTS senizens_leave.requests (
      id text PRIMARY KEY, batch_id text NOT NULL, employee_id text NOT NULL, department text NOT NULL,
      starts_on date NOT NULL, ends_on date NOT NULL, leave_type text NOT NULL CHECK (leave_type IN ('พักร้อน','ลากิจ','ลาป่วย','อื่นๆ')),
      state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected','cancelled')),
      proposer text NOT NULL, reviewer text, created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz, decision_note text CHECK (length(decision_note) <= 300),
      manager_reviewer text, manager_at timestamptz,
      FOREIGN KEY (batch_id, employee_id) REFERENCES attendance.employees(batch_id, employee_id),
      CHECK (ends_on >= starts_on AND ends_on - starts_on < 90),
      CHECK ((state = 'pending' AND reviewer IS NULL AND decided_at IS NULL) OR (state <> 'pending' AND reviewer IS NOT NULL AND decided_at IS NOT NULL)),
      CHECK (state NOT IN ('approved','rejected') OR proposer <> reviewer),
      CHECK ((manager_reviewer IS NULL) = (manager_at IS NULL)),
      CHECK (manager_reviewer IS NULL OR manager_reviewer <> proposer),
      CHECK (state <> 'approved' OR (manager_reviewer IS NOT NULL AND manager_reviewer <> reviewer))
    )`
    await tx`CREATE INDEX IF NOT EXISTS leave_batch_dates ON senizens_leave.requests(batch_id, employee_id, starts_on, ends_on)`
  }).then(() => undefined).catch(error => { schema = undefined; throw error })
  return {
    async read(month) {
      await ready()
      return sql.begin('isolation level repeatable read read only', tx => snapshot(tx, month))
    },
    async submit(user: UserProfile, value: unknown) {
      await ready()
      return sql.begin(async tx => {
        // Import, roster and leave writes share a lock; overlap validation is atomic.
        await tx`SELECT pg_advisory_xact_lock(771205, 1)`
        const draft = prepareLeave(await snapshot(tx), user, value, true)
        const [row] = await tx<Row[]>`INSERT INTO senizens_leave.requests (id, batch_id, employee_id, department, starts_on, ends_on, leave_type, proposer)
          VALUES (${randomUUID()}, ${draft.batch}, ${draft.employee}, ${draft.department}, ${draft.startsOn}::date, ${draft.endsOn}::date, ${draft.type}, ${user.id})
          RETURNING id, batch_id, employee_id, department, starts_on::text, ends_on::text, leave_type, state, proposer, reviewer, created_at, decided_at, decision_note, manager_reviewer, manager_at`
        return publicLeave(requestOf(row), user)
      })
    },
    async decide(user: UserProfile, value: unknown) {
      const { id, decision, note } = leaveDecision(value)
      await ready()
      return sql.begin(async tx => {
        await tx`SELECT pg_advisory_xact_lock(771205, 1)`
        const data = await snapshot(tx)
        const row = data.records.find(row => row.source === 'request' && row.id === id)
        if (!row) throw new LeaveError(404, 'ไม่พบคำขอ')
        checkLeaveDecision(data, user, row, decision)
        if (row.stage === 'manager' && decision === 'approved') {
          const [advanced] = await tx<Row[]>`UPDATE senizens_leave.requests SET manager_reviewer = ${user.id}, manager_at = now()
            WHERE id = ${id} AND state = 'pending' AND manager_reviewer IS NULL
            RETURNING id, batch_id, employee_id, department, starts_on::text, ends_on::text, leave_type, state, proposer, reviewer, created_at, decided_at, decision_note, manager_reviewer, manager_at`
          if (!advanced) throw new LeaveError(409, 'คำขอถูกดำเนินการแล้ว')
          return publicLeave(requestOf(advanced), user)
        }
        const [saved] = await tx<Row[]>`UPDATE senizens_leave.requests SET state = ${decision}, reviewer = ${user.id}, decided_at = now(), decision_note = ${note || null}
          WHERE id = ${id} AND state = 'pending' RETURNING id, batch_id, employee_id, department, starts_on::text, ends_on::text, leave_type, state, proposer, reviewer, created_at, decided_at, decision_note, manager_reviewer, manager_at`
        if (!saved) throw new LeaveError(409, 'คำขอถูกดำเนินการแล้ว')
        return publicLeave(requestOf(saved), user)
      })
    },
    close: () => sql.end({ timeout: 5 }),
  }
}
