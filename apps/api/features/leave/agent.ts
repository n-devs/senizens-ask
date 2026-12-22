import type { Context, ExecutiveCard } from '../../../../packages/contracts/ask.ts'
import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import { leaveNote, leaveLabels, type LeaveDraft } from '../../../../packages/contracts/leave.ts'
import type { ToolArgs } from '../plugins/tool-safety.ts'
import { LeaveError, leaveMonth, leaveReport, leaveScope, prepareLeave, type LeaveStore } from './service.ts'

export async function leaveTool(name: string, args: ToolArgs, store: LeaveStore, user: UserProfile, context?: Context): Promise<{ result: unknown; cards: ExecutiveCard[]; draft?: LeaveDraft }> {
  try {
    const month = leaveMonth(args.month ?? (typeof args.date === 'string' ? args.date.slice(0, 7) : undefined) ?? context?.month)
    const snapshot = await store.read(month)
    if (name === 'leave_scope') {
      const scope = leaveScope(snapshot, user)
      const offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 12)
      return { result: { ...scope, employees: scope.employees.slice(offset, offset + limit), employeeCount: scope.employees.length }, cards: [] }
    }
    if (name === 'leave_prepare_request') {
      const draft = prepareLeave(snapshot, user, args)
      return { result: { prepared: true, submitted: false, startsOn: draft.startsOn, endsOn: draft.endsOn, days: draft.days, note: 'Human review and submission required; no leave has been approved.' }, cards: [], draft }
    }
    const summary = name === 'leave_summary', calendar = name === 'leave_calendar'
    const report = leaveReport(snapshot, user, { ...args, month: snapshot.month, ...(name === 'leave_requests' ? { source: 'request' } : {}), limit: summary || calendar ? 1 : args.limit ?? 12 })
    if (summary) return { result: { month: report.month, ...report.summary, departments: report.departments, definitions: leaveNote }, cards: [
      { kind: 'kpi', title: 'ใบลาอนุมัติ', value: report.summary.approved, unit: 'รายการ' },
      { kind: 'kpi', title: 'วันลาอนุมัติ', value: report.summary.approvedDays, unit: 'วัน-คน' },
      { kind: 'kpi', title: 'รออนุมัติ', value: report.summary.pending, unit: 'รายการ' },
      { kind: 'bar', title: 'วันลาอนุมัติรายแผนก', unit: 'วัน-คน', items: report.departments.slice(0, 12).map(row => ({ label: row.department, value: row.summary.approvedDays })) },
    ] }
    if (calendar) return { result: { month: report.month, daily: report.daily, definitions: leaveNote }, cards: [{ kind: 'bar', title: 'จำนวนคนลาอนุมัติรายวัน', unit: 'คน', items: report.daily.map(row => ({ label: row.date.slice(8), value: row.people })) }] }
    // Never send leave categories (which can reveal health), notes, or reviewer identities to the model.
    const rows = report.rows.map(({ employee, department, startsOn, endsOn, state, stage, source, days }) => ({ employee, department, startsOn, endsOn, state, stage, source, days }))
    return { result: { month: report.month, total: report.total, limit: report.limit, offset: report.offset, rows, definitions: leaveNote },
      cards: [{ kind: 'table', title: 'รายการใบลา', data: { columns: ['รหัส', 'แผนก', 'เริ่ม', 'สิ้นสุด', 'สถานะ'], rows: rows.map(row => [row.employee, row.department, row.startsOn, row.endsOn, leaveLabels[row.state]]) } }] }
  } catch (error) {
    if (error instanceof LeaveError) return { result: { error: error.status === 403 ? 'Access denied' : error.status === 409 ? 'Overlapping leave or stale data' : 'Invalid leave request' }, cards: [] }
    throw error
  }
}
