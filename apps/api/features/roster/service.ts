import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import { canApproveRoster, canProposeRoster, rosterShifts, rosterStates, type RosterCell, type RosterDraft, type RosterMatrix, type RosterQueue, type RosterReport, type RosterRequest, type RosterScope, type RosterShift, type RosterState, type RosterSummary } from '../../../../packages/contracts/roster.ts'
import type { Leave } from '../../../../packages/attendance/model.ts'

export class RosterError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 503
  constructor(status: 400 | 403 | 404 | 409 | 503, message: string) { super(message); this.status = status }
}
const invalid = () => new RosterError(400, 'ข้อมูลตารางเวรไม่ถูกต้อง')
const denied = () => new RosterError(403, 'ไม่มีสิทธิ์จัดการข้อมูลตารางเวรนี้')
const conflict = () => new RosterError(409, 'ข้อมูลเวรเปลี่ยนแปลงหรือมีคำขอค้างอยู่ กรุณาโหลดใหม่')
export type StoredRequest = Omit<RosterRequest, 'mine' | 'canDecide' | 'canCancel'> & { proposer: string; reviewer: string | null }
export interface RosterSnapshot {
  batch: string; month: string; months: string[]
  employees: Map<string, { department: string; roster: Map<string, RosterShift> }>
  leaves: Leave[]; requests: StoredRequest[]
}
export interface RosterStore {
  read(month?: string): Promise<RosterSnapshot>
  submit(user: UserProfile, input: unknown): Promise<RosterRequest>
  decide(user: UserProfile, input: unknown): Promise<RosterRequest>
  close(): Promise<void>
}
export const validMonth = (month: unknown): month is string => typeof month === 'string' && /^(20\d{2}|2100)-(0[1-9]|1[0-2])$/.test(month)
export const validDate = (date: unknown): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && validMonth(date.slice(0, 7)) &&
  Number.isFinite(Date.parse(date + 'T00:00:00Z')) && new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) === date
const shiftOf = (value: unknown): value is RosterShift => rosterShifts.includes(value as RosterShift)
const object = (value: unknown, keys: string[]) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw invalid()
  return value as Record<string, unknown>
}
const page = (query: Record<string, unknown>, max = 100) => {
  const limit = query.limit ?? 30, offset = query.offset ?? 0
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > max || typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > 1000000) throw invalid()
  return { limit, offset }
}
const visible = (user: UserProfile, id: string, department: string) => user.role === 'employee' ? id === user.employee && department === user.department
  : user.role === 'manager' ? department === user.department : true
const people = (snapshot: RosterSnapshot, user: UserProfile) => [...snapshot.employees].filter(([id, person]) => visible(user, id, person.department))
const leaveOn = (snapshot: RosterSnapshot, id: string, date: string) => snapshot.leaves.some(leave => leave.id === id && date >= leave.start && date <= leave.end)
export function rosterDays(month: string) {
  if (!validMonth(month)) throw invalid()
  const [year, num] = month.split('-').map(Number)
  return Array.from({ length: new Date(Date.UTC(year, num, 0)).getUTCDate() }, (_, i) => month + '-' + String(i + 1).padStart(2, '0'))
}
export function rosterScope(snapshot: RosterSnapshot, user: UserProfile): RosterScope {
  const authorized = people(snapshot, user).map(([id, person]) => ({ id, department: person.department }))
  return { months: snapshot.months, month: snapshot.month, departments: [...new Set(authorized.map(person => person.department))].sort(), employees: authorized,
    canPropose: canProposeRoster(user.role), canApprove: canApproveRoster(user.role) }
}
export function rosterMonth(value: unknown) {
  if (value === undefined) return undefined
  if (!validMonth(value)) throw invalid()
  return value
}
function rosterCells(snapshot: RosterSnapshot, user: UserProfile, value: unknown) {
  const query = object(value, ['month', 'date', 'department', 'employee', 'shift', 'conflicts', 'limit', 'offset'])
  if (query.month !== undefined && query.month !== snapshot.month || query.date !== undefined && (!validDate(query.date) || !query.date.startsWith(snapshot.month + '-')) ||
      query.shift !== undefined && !shiftOf(query.shift) || query.conflicts !== undefined && typeof query.conflicts !== 'boolean') throw invalid()
  const scope = rosterScope(snapshot, user)
  if (query.department !== undefined && (typeof query.department !== 'string' || !scope.departments.includes(query.department))) throw denied()
  if (query.employee !== undefined && !scope.employees.some(person => person.id === query.employee && (!query.department || person.department === query.department))) throw denied()
  const days = rosterDays(snapshot.month).filter(date => !query.date || query.date === date)
  const changed = new Set(snapshot.requests.filter(change => change.state === 'approved').map(change => change.employee + ':' + change.date))
  const pending = new Set(snapshot.requests.filter(change => change.state === 'pending').map(change => change.employee + ':' + change.date))
  const rows: RosterCell[] = people(snapshot, user).filter(([id, person]) => (!query.department || query.department === person.department) && (!query.employee || query.employee === id))
    .flatMap(([id, person]) => days.map(date => ({ id, department: person.department, date, shift: person.roster.get(date) ?? null,
      approvedLeave: leaveOn(snapshot, id, date), changed: changed.has(id + ':' + date), pending: user.role !== 'employee' && pending.has(id + ':' + date) })))
    .filter(row => (!query.shift || query.shift === row.shift) && (!query.conflicts || row.approvedLeave && row.shift && row.shift !== 'OFF'))
  return { rows, days, ...page(query) }
}
function summary(rows: RosterCell[]): RosterSummary {
  const counts = { D: 0, N: 0, M: 0, OFF: 0 }, available = { D: 0, N: 0, M: 0 }
  let missing = 0, leaveConflicts = 0
  for (const row of rows) {
    if (!row.shift) { missing++; continue }
    counts[row.shift]++
    if (row.shift !== 'OFF') { if (row.approvedLeave) leaveConflicts++; else available[row.shift]++ }
  }
  return { people: new Set(rows.map(row => row.id)).size, counts, missing, leaveConflicts, available }
}
export function rosterReport(snapshot: RosterSnapshot, user: UserProfile, query: unknown): RosterReport {
  const { rows, days, limit, offset } = rosterCells(snapshot, user, query)
  const departments = [...new Set(rows.map(row => row.department))].sort()
  const sorted = rows.toSorted((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  return { month: snapshot.month, total: rows.length, limit, offset, summary: summary(rows), rows: sorted.slice(offset, offset + limit),
    daily: days.map(date => ({ date, summary: summary(rows.filter(row => row.date === date)) })),
    departments: departments.map(department => ({ department, summary: summary(rows.filter(row => row.department === department)) })) }
}
export function rosterMatrix(snapshot: RosterSnapshot, user: UserProfile, query: unknown): RosterMatrix {
  const { rows, days, limit, offset } = rosterCells(snapshot, user, query)
  const groups = new Map<string, RosterCell[]>()
  for (const row of rows) { if (!groups.has(row.id)) groups.set(row.id, []); groups.get(row.id)!.push(row) }
  return { month: snapshot.month, days, total: groups.size, limit, offset, employees: [...groups].slice(offset, offset + limit).map(([id, cells]) => ({ id, department: cells[0].department, cells })) }
}
export const publicRequest = (request: StoredRequest, user: UserProfile): RosterRequest => {
  const { proposer, reviewer: _, ...fields } = request
  return { ...fields, mine: proposer === user.id, canDecide: request.state === 'pending' && proposer !== user.id && canApproveRoster(user.role),
    canCancel: request.state === 'pending' && proposer === user.id && canProposeRoster(user.role) }
}
export function rosterQueue(snapshot: RosterSnapshot, user: UserProfile, value: unknown): RosterQueue {
  const query = object(value, ['month', 'state', 'limit', 'offset'])
  if (query.month !== undefined && query.month !== snapshot.month || query.state !== undefined && !rosterStates.includes(query.state as RosterState)) throw invalid()
  const { limit, offset } = page(query)
  // Employees see their published roster, but not internal reasons or approval history.
  if (user.role === 'employee') throw denied()
  const rows = snapshot.requests.filter(row => visible(user, row.employee, row.department) && (!query.state || query.state === row.state)).toReversed()
  return { total: rows.length, limit, offset, requests: rows.slice(offset, offset + limit).map(row => publicRequest(row, user)) }
}
export function prepareRoster(snapshot: RosterSnapshot, user: UserProfile, value: unknown, submit = false): RosterDraft {
  if (!canProposeRoster(user.role)) throw denied()
  const input = object(value, ['employee', 'date', 'shift', 'expected', 'reason', 'batch'])
  if (typeof input.employee !== 'string' || !validDate(input.date) || !input.date.startsWith(snapshot.month + '-') || !shiftOf(input.shift) ||
      typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 300) throw invalid()
  const person = snapshot.employees.get(input.employee)
  if (!person || !visible(user, input.employee, person.department)) throw denied()
  const current = person.roster.get(input.date) ?? null
  if (current === input.shift || submit && (input.batch !== snapshot.batch || !Object.hasOwn(input, 'expected') || input.expected !== current) ||
      snapshot.requests.some(row => row.state === 'pending' && row.employee === input.employee && row.date === input.date)) throw conflict()
  if (input.shift !== 'OFF' && leaveOn(snapshot, input.employee, input.date)) throw new RosterError(409, 'มีวันลาอนุมัติแล้ว ไม่สามารถจัดเวรทำงานในวันดังกล่าว')
  return { employee: input.employee, department: person.department, date: input.date, shift: input.shift, expected: current, reason: input.reason.trim(), batch: snapshot.batch }
}
export function decisionInput(value: unknown) {
  const input = object(value, ['id', 'decision', 'note'])
  if (typeof input.id !== 'string' || !/^[a-f0-9-]{36}$/.test(input.id) || !['approved', 'rejected', 'cancelled'].includes(String(input.decision)) ||
      input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 300) || input.decision === 'rejected' && !(input.note as string | undefined)?.trim()) throw invalid()
  return { id: input.id, decision: input.decision as Exclude<RosterState, 'pending'>, note: (input.note as string | undefined)?.trim() ?? '' }
}
export function checkDecision(snapshot: RosterSnapshot, user: UserProfile, request: StoredRequest, decision: Exclude<RosterState, 'pending'>) {
  if (!visible(user, request.employee, request.department) || (decision === 'cancelled' ? request.proposer !== user.id || !canProposeRoster(user.role) : !canApproveRoster(user.role) || request.proposer === user.id)) throw denied()
  if (request.batch !== snapshot.batch || request.state !== 'pending') throw conflict()
  if (decision === 'approved') {
    const person = snapshot.employees.get(request.employee)
    if (!person || person.department !== request.department || (person.roster.get(request.date) ?? null) !== request.expected ||
        request.shift !== 'OFF' && leaveOn(snapshot, request.employee, request.date)) throw conflict()
  }
}
