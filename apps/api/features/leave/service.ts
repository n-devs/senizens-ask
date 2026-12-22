import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import { leaveStates, leaveTypes, type LeaveDraft, type LeaveRecord, type LeaveReport, type LeaveScope, type LeaveState, type LeaveSummary, type LeaveType } from '../../../../packages/contracts/leave.ts'
import { validDate, validMonth, rosterDays } from '../roster/service.ts'

export class LeaveError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 503
  constructor(status: 400 | 403 | 404 | 409 | 503, message: string) { super(message); this.status = status }
}
const invalid = () => new LeaveError(400, 'กรุณาตรวจสอบข้อมูลใบลา')
const denied = () => new LeaveError(403, 'ไม่มีสิทธิ์ดำเนินการกับใบลานี้')
const overlap = (a: string, b: string, c: string, d: string) => a <= d && b >= c
const daysBetween = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / 86400000 + 1
export type StoredLeave = Omit<LeaveRecord, 'days' | 'canDecide' | 'canCancel'> & { batch: string; proposer?: string; reviewer?: string | null; managerReviewer?: string | null }
export interface LeaveSnapshot { batch: string; month: string; months: string[]; employees: Map<string, string>; records: StoredLeave[] }
export interface LeaveStore {
  read(month?: string): Promise<LeaveSnapshot>
  submit(user: UserProfile, value: unknown): Promise<LeaveRecord>
  decide(user: UserProfile, value: unknown): Promise<LeaveRecord>
  close(): Promise<void>
}
const object = (value: unknown, keys: string[]) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw invalid()
  return value as Record<string, unknown>
}
export function leaveMonth(value: unknown) { if (value === undefined) return undefined; if (!validMonth(value)) throw invalid(); return value }
export const canApplyLeave = (user: UserProfile) => user.role === 'employee' && !!user.employee && !!user.department
const visible = (user: UserProfile, employee: string, department: string) => user.role === 'employee' ? employee === user.employee && department === user.department
  : user.role === 'manager' ? department === user.department : true
const approver = (user: UserProfile) => ['manager', 'hr'].includes(user.role)
const canDecide = (user: UserProfile, row: StoredLeave) => row.source === 'request' && row.state === 'pending' &&
  (row.stage === 'manager' && user.role === 'manager' || row.stage === 'hr' && user.role === 'hr' && row.managerReviewer !== user.id) &&
  row.proposer !== user.id && row.employee !== user.employee && visible(user, row.employee, row.department)
const canCancel = (user: UserProfile, row: StoredLeave) => row.source === 'request' && row.state === 'pending' && row.proposer === user.id && canApplyLeave(user) && visible(user, row.employee, row.department)
export function leaveScope(snapshot: LeaveSnapshot, user: UserProfile): LeaveScope {
  const employees = [...snapshot.employees].filter(([id, department]) => visible(user, id, department)).map(([id, department]) => ({ id, department }))
  const months = new Set(snapshot.months)
  for (const row of snapshot.records) if (visible(user, row.employee, row.department)) {
    if (!validDate(row.startsOn) || !validDate(row.endsOn)) continue
    const month = new Date(row.startsOn.slice(0, 7) + '-01T00:00:00Z')
    while (month.toISOString().slice(0, 7) <= row.endsOn.slice(0, 7)) {
      months.add(month.toISOString().slice(0, 7))
      month.setUTCMonth(month.getUTCMonth() + 1)
    }
  }
  return { month: snapshot.month, months: [...months].sort(), employees, departments: [...new Set(employees.map(p => p.department))].sort(),
    applicant: canApplyLeave(user) && employees.some(p => p.id === user.employee) ? user.employee! : null, canApprove: approver(user) }
}
export function publicLeave(row: StoredLeave, user: UserProfile): LeaveRecord {
  const { batch: _, proposer: __, reviewer: ___, managerReviewer: ____, decisionNote, ...record } = row
  // Only the requester or authorized reviewer may see the workflow note.
  const note = row.proposer === user.id || approver(user) && visible(user, row.employee, row.department)
  return { ...record, days: daysBetween(row.startsOn, row.endsOn), canDecide: canDecide(user, row), canCancel: canCancel(user, row), ...(note ? { decisionNote } : {}) }
}
function summarize(rows: StoredLeave[], dates: string[]): LeaveSummary {
  const counts = { approved: 0, pending: 0, rejected: 0, cancelled: 0, unknown: 0 }
  const approvedDays = new Set<string>(), people = new Set<string>()
  for (const row of rows) {
    counts[row.state]++
    if (row.state === 'approved') {
      people.add(row.employee)
      for (const date of dates) if (date >= row.startsOn && date <= row.endsOn) approvedDays.add(row.employee + ':' + date)
    }
  }
  return { applications: rows.length, ...counts, approvedDays: approvedDays.size, people: people.size }
}
export function leaveReport(snapshot: LeaveSnapshot, user: UserProfile, value: unknown): LeaveReport {
  const q = object(value, ['month', 'department', 'employee', 'date', 'state', 'stage', 'source', 'limit', 'offset'])
  if (q.month !== undefined && q.month !== snapshot.month || q.date !== undefined && (!validDate(q.date) || !q.date.startsWith(snapshot.month)) ||
    q.state !== undefined && !leaveStates.includes(q.state as LeaveState) || q.stage !== undefined && !['manager', 'hr', 'complete'].includes(String(q.stage)) ||
    q.source !== undefined && q.source !== 'import' && q.source !== 'request') throw invalid()
  const scope = leaveScope(snapshot, user)
  if (q.department !== undefined && !scope.departments.includes(q.department as string) || q.employee !== undefined && !scope.employees.some(p => p.id === q.employee && (!q.department || p.department === q.department))) throw denied()
  const limit = q.limit ?? 30, offset = q.offset ?? 0
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100 || typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > 1000000) throw invalid()
  const dates = rosterDays(snapshot.month).filter(date => !q.date || q.date === date)
  const rows = snapshot.records.filter(row => visible(user, row.employee, row.department) && overlap(row.startsOn, row.endsOn, dates[0], dates.at(-1)!) &&
    (!q.department || q.department === row.department) && (!q.employee || q.employee === row.employee) && (!q.state || q.state === row.state) && (!q.stage || q.stage === row.stage) && (!q.source || q.source === row.source))
    .sort((a, b) => b.startsOn.localeCompare(a.startsOn) || a.employee.localeCompare(b.employee) || a.id.localeCompare(b.id))
  return { month: snapshot.month, total: rows.length, limit, offset, summary: summarize(rows, dates), rows: rows.slice(offset, offset + limit).map(row => publicLeave(row, user)),
    daily: dates.map(date => { const matching = rows.filter(row => overlap(row.startsOn, row.endsOn, date, date)); return { date, people: new Set(matching.filter(row => row.state === 'approved').map(row => row.employee)).size, pending: new Set(matching.filter(row => row.state === 'pending').map(row => row.employee)).size } }),
    departments: [...new Set(rows.map(row => row.department))].sort().map(department => ({ department, summary: summarize(rows.filter(row => row.department === department), dates) })) }
}
export function prepareLeave(snapshot: LeaveSnapshot, user: UserProfile, value: unknown, submit = false): LeaveDraft {
  if (!canApplyLeave(user)) throw denied()
  const input = object(value, ['startsOn', 'endsOn', 'type', 'batch'])
  if (!validDate(input.startsOn) || !validDate(input.endsOn) || input.startsOn > input.endsOn || daysBetween(input.startsOn, input.endsOn) > 90 || !leaveTypes.includes(input.type as LeaveType)) throw invalid()
  if (snapshot.employees.get(user.employee!) !== user.department) throw denied()
  if (submit && input.batch !== snapshot.batch || snapshot.records.some(row => row.employee === user.employee && ['pending', 'approved'].includes(row.state) && overlap(input.startsOn as string, input.endsOn as string, row.startsOn, row.endsOn))) throw new LeaveError(409, 'มีใบลาซ้ำหรือข้อมูลนำเข้าเปลี่ยนแปลง กรุณาตรวจสอบอีกครั้ง')
  return { startsOn: input.startsOn, endsOn: input.endsOn, type: input.type as LeaveType, batch: snapshot.batch, employee: user.employee!, department: user.department!, days: daysBetween(input.startsOn, input.endsOn) }
}
export function leaveDecision(value: unknown) {
  const input = object(value, ['id', 'decision', 'note'])
  if (typeof input.id !== 'string' || !/^[a-f0-9-]{36}$/.test(input.id) || !['approved', 'rejected', 'cancelled'].includes(String(input.decision)) ||
    input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 300) || input.decision === 'rejected' && !(input.note as string | undefined)?.trim()) throw invalid()
  return { id: input.id, decision: input.decision as 'approved' | 'rejected' | 'cancelled', note: (input.note as string | undefined)?.trim() ?? '' }
}
export function checkLeaveDecision(snapshot: LeaveSnapshot, user: UserProfile, row: StoredLeave, decision: ReturnType<typeof leaveDecision>['decision']) {
  if (!visible(user, row.employee, row.department)) throw denied()
  if (row.state !== 'pending' || snapshot.employees.get(row.employee) !== row.department) throw new LeaveError(409, 'คำขอไม่อยู่ในสถานะที่ดำเนินการได้')
  if (decision === 'cancelled' ? !canCancel(user, row) : !canDecide(user, row)) throw denied()
  if (decision === 'approved' && snapshot.records.some(other => other.id !== row.id && other.employee === row.employee && other.state === 'approved' && overlap(row.startsOn, row.endsOn, other.startsOn, other.endsOn))) throw new LeaveError(409, 'มีใบลาที่อนุมัติแล้วในช่วงวันที่เดียวกัน')
}
export function importedState(status: string): LeaveState {
  if (['อนุมัติ', 'approved'].includes(status.trim().toLowerCase())) return 'approved'
  if (['รออนุมัติ', 'pending'].includes(status.trim().toLowerCase())) return 'pending'
  if (['ไม่อนุมัติ', 'rejected'].includes(status.trim().toLowerCase())) return 'rejected'
  if (['ยกเลิก', 'cancelled'].includes(status.trim().toLowerCase())) return 'cancelled'
  return 'unknown'
}
