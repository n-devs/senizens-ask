import type { Dataset } from '../../../../packages/attendance/model.ts'
import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import type { Context, ExecutiveCard } from '../../../../packages/contracts/ask.ts'
import { timeAttendanceNote, timeStatusLabels, type TimeAttendanceReport } from '../../../../packages/contracts/time-attendance.ts'
import { timeAttendanceReport, timeAttendanceScope, TimeAttendanceError } from './service.ts'
import type { ToolArgs } from '../plugins/tool-safety.ts'

const shortTime = (value: string | null, date: string) => value ? value.slice(11) + (value.slice(0, 10) !== date ? ' +1' : '') : '—'
const columns = ['วันที่', 'รหัสพนักงาน', 'แผนก', 'เวร', 'เข้า', 'ออก', 'สาย (นาที)', 'ออกก่อน (นาที)', 'สถานะ']
function table(report: TimeAttendanceReport): Extract<ExecutiveCard, { kind: 'table' }> {
  return { kind: 'table', title: 'รายการลงเวลา ' + report.month, data: { columns, rows: report.rows.slice(0, 12).map(row => [
    row.date, row.id, row.department, row.planned ?? '—', shortTime(row.entry, row.date), shortTime(row.exit, row.date),
    row.lateMinutes === null ? '—' : String(row.lateMinutes), row.earlyMinutes === null ? '—' : String(row.earlyMinutes), timeStatusLabels[row.status],
  ]) } }
}
function summaryCards(report: TimeAttendanceReport): ExecutiveCard[] {
  const { summary } = report
  return [
    { kind: 'kpi', title: 'เวรที่จับคู่เข้า–ออกได้', value: summary.paired, unit: 'เวร' },
    { kind: 'kpi', title: 'มาสาย', value: summary.late, unit: 'เวร' },
    { kind: 'kpi', title: 'ออกก่อน', value: summary.early, unit: 'เวร' },
    { kind: 'kpi', title: 'ต้องตรวจสอบ (รวมไม่พบสแกน)', value: summary.counts.review + summary.counts['no-scan'], unit: 'รายการ' },
    { kind: 'bar', title: 'สถานะลงเวลา', items: Object.entries(summary.counts).filter(([, n]) => n > 0).map(([status, value]) => ({ label: timeStatusLabels[status as keyof typeof timeStatusLabels], value })), unit: 'รายการ' },
  ]
}

export function timeAttendanceTool(name: string, args: ToolArgs, db: Dataset, user: UserProfile, context?: Context): { result: unknown; cards: ExecutiveCard[] } {
  try {
    if (name === 'time_attendance_scope') {
      const scope = timeAttendanceScope(db, user)
      const offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 10)
      return { result: { ...scope, employees: scope.employees.slice(offset, offset + limit), employeeCount: scope.employees.length, offset, limit }, cards: [] }
    }
    const summary = name === 'time_attendance_summary'
    const employeeDetail = name === 'time_attendance_employee'
    const report = timeAttendanceReport(db, user, {
      ...args, month: args.month ?? context?.month ?? db.catalog.months.at(-1),
      ...(name === 'time_attendance_exceptions' ? { exceptions: true } : {}),
      offset: summary ? 0 : args.offset ?? 0, limit: summary ? 1 : args.limit ?? 10,
    })
    if (summary) return { result: { month: report.month, ...report.summary, definitions: timeAttendanceNote }, cards: summaryCards(report) }
    return { result: { month: report.month, total: report.total, limit: report.limit, offset: report.offset,
      rows: report.rows.map(({ scans, ...row }) => employeeDetail ? { ...row, scans } : row), definitions: timeAttendanceNote },
      cards: [table(report)] }
  } catch (error) {
    if (error instanceof TimeAttendanceError) return { result: { error: error.status === 403 ? 'Access denied' : 'Invalid attendance filter' }, cards: [] }
    throw error
  }
}
