import { dateText, type Dataset } from '../../../../packages/attendance/model.ts'
import { reportDays, scanCoverage, timeSummary } from '../../../../packages/attendance/time.ts'
import { timeExceptions, timeStatuses, type TimeAttendanceDay, type TimeAttendanceReport, type TimeAttendanceScope, type TimeStatus } from '../../../../packages/contracts/time-attendance.ts'
import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import { scopedDataset } from '../auth/policy.ts'

export class TimeAttendanceError extends Error {
  readonly status: 400 | 403
  constructor(status: 400 | 403, message: string) { super(message); this.status = status }
}
const invalid = () => new TimeAttendanceError(400, 'ตัวกรองลงเวลาไม่ถูกต้อง')
const forbidden = () => new TimeAttendanceError(403, 'ไม่อนุญาตให้เข้าถึงข้อมูลพนักงานหรือแผนกนี้')
const keys = new Set(['month', 'date', 'department', 'employee', 'status', 'exceptions', 'limit', 'offset'])

function summarizeBy(rows: TimeAttendanceDay[], key: 'date' | 'department') {
  const groups = new Map<string, TimeAttendanceDay[]>()
  for (const row of rows) {
    if (!groups.has(row[key])) groups.set(row[key], [])
    groups.get(row[key])!.push(row)
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, items]) =>
    ({ name, total: items.length, summary: timeSummary(items) }))
}

export function timeAttendanceScope(full: Dataset, user: UserProfile): TimeAttendanceScope {
  // Only reachable after checking this plugin grant, separately from the OT plugin.
  const scoped = scopedDataset(full, user, true)
  const coverage = scanCoverage(full)
  return {
    months: scoped.catalog.months, departments: scoped.catalog.departments,
    employees: [...scoped.employees].map(([id, person]) => ({ id, department: person.department })).sort((a, b) => a.id.localeCompare(b.id)),
    coverage: coverage ? { from: dateText(coverage.first), through: dateText(coverage.last) } : null,
  }
}

export function timeAttendanceReport(full: Dataset, user: UserProfile, value: unknown): TimeAttendanceReport {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.has(key))) throw invalid()
  const query = value as Record<string, unknown>
  const scoped = scopedDataset(full, user, true)
  const month = query.month ?? scoped.catalog.months.at(-1)
  if (typeof month !== 'string' || !scoped.catalog.months.includes(month)) throw invalid()
  if (query.date !== undefined) {
    if (typeof query.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(query.date) || !query.date.startsWith(month + '-')) throw invalid()
    const date = new Date(query.date + 'T00:00:00Z')
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== query.date) throw invalid()
  }
  if (query.department !== undefined && (typeof query.department !== 'string' || !scoped.catalog.departments.includes(query.department))) throw forbidden()
  if (query.employee !== undefined && (typeof query.employee !== 'string' || !scoped.employees.has(query.employee) ||
      query.department !== undefined && scoped.employees.get(query.employee)?.department !== query.department)) throw forbidden()
  if (query.status !== undefined && !timeStatuses.includes(query.status as TimeStatus) ||
      query.exceptions !== undefined && typeof query.exceptions !== 'boolean') throw invalid()
  const limit = query.limit ?? 50, offset = query.offset ?? 0
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
      typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > 1000000) throw invalid()
  const people = new Map([...scoped.employees].filter(([id, person]) =>
    (query.department === undefined || query.department === person.department) && (query.employee === undefined || query.employee === id)))
  const selected: Dataset = { ...scoped, employees: people, records: scoped.records.filter(record => people.has(record.id)), leaves: scoped.leaves.filter(leave => people.has(leave.id)) }
  const rows = reportDays(selected, month, scanCoverage(full)).filter(row =>
    (query.date === undefined || row.date === query.date) && (query.status === undefined || row.status === query.status) &&
    (!query.exceptions || timeExceptions.includes(row.status)))
  return { month, summary: timeSummary(rows),
    daily: summarizeBy(rows, 'date').map(({ name, ...data }) => ({ date: name, ...data })),
    departments: summarizeBy(rows, 'department').map(({ name, ...data }) => ({ department: name, ...data })),
    total: rows.length, offset, limit, rows: rows.slice(offset, offset + limit) }
}
