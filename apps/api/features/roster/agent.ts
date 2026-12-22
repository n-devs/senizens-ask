import type { Context, ExecutiveCard } from '../../../../packages/contracts/ask.ts'
import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import { rosterNote, type RosterDraft } from '../../../../packages/contracts/roster.ts'
import type { ToolArgs } from '../plugins/tool-safety.ts'
import { prepareRoster, rosterMonth, rosterQueue, rosterReport, rosterScope, RosterError, type RosterStore } from './service.ts'

export async function rosterTool(name: string, args: ToolArgs, store: RosterStore, user: UserProfile, context?: Context): Promise<{ result: unknown; cards: ExecutiveCard[]; draft?: RosterDraft }> {
  try {
    const month = rosterMonth(args.month ?? (typeof args.date === 'string' ? args.date.slice(0, 7) : undefined) ?? context?.month)
    const snapshot = await store.read(month)
    if (name === 'roster_scope') {
      const scope = rosterScope(snapshot, user), offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 10)
      return { result: { ...scope, employees: scope.employees.slice(offset, offset + limit), employeeCount: scope.employees.length }, cards: [] }
    }
    if (name === 'roster_prepare_change') {
      const draft = prepareRoster(snapshot, user, args)
      return { result: { prepared: true, submitted: false, employee: draft.employee, department: draft.department, date: draft.date, from: draft.expected, to: draft.shift, note: 'Human must review and submit. Approval by a separate authorized user is required.' }, cards: [], draft }
    }
    if (name === 'roster_requests') {
      const queue = rosterQueue(snapshot, user, { ...args, month: snapshot.month, limit: args.limit ?? 12 })
      const requests = queue.requests.map(({ id, employee, department, date, expected, shift, state }) => ({ id, employee, department, date, expected, shift, state }))
      return { result: { total: queue.total, requests }, cards: [{ kind: 'table', title: 'คำขอจัดเวร', data: { columns: ['พนักงาน', 'วันที่', 'เวรเดิม', 'เวรใหม่', 'สถานะ'], rows: requests.slice(0, 12).map(row => [row.employee, row.date, row.expected ?? '—', row.shift, row.state]) } }] }
    }
    const summary = name === 'roster_summary'
    const report = rosterReport(snapshot, user, { ...args, month: snapshot.month, ...(name === 'roster_conflicts' ? { conflicts: true } : {}), limit: summary ? 1 : args.limit ?? 12, offset: summary ? 0 : args.offset ?? 0 })
    if (summary) {
      const data = report.summary
      return { result: { ...data, month: report.month, definitions: rosterNote }, cards: [
        { kind: 'kpi', title: 'เวรที่จัดแล้ว', value: data.counts.D + data.counts.N + data.counts.M, unit: 'เวร' },
        { kind: 'kpi', title: 'ยังไม่ได้จัดเวร', value: data.missing, unit: 'วัน-คน' },
        { kind: 'kpi', title: 'เวรตรงวันลาอนุมัติ', value: data.leaveConflicts, unit: 'เวร' },
        { kind: 'bar', title: 'เวรตามประเภท', unit: 'รายการ', items: Object.entries(data.counts).map(([label, value]) => ({ label, value })) },
      ] }
    }
    return { result: { month: report.month, total: report.total, rows: report.rows, limit: report.limit, offset: report.offset, definitions: rosterNote },
      cards: [{ kind: 'table', title: 'ตารางเวร ' + report.month, data: { columns: ['รหัส', 'แผนก', 'วันที่', 'เวร', 'ลาอนุมัติ', 'แก้ไขแล้ว'], rows: report.rows.slice(0, 12).map(row => [row.id, row.department, row.date, row.shift ?? 'ยังไม่ได้จัด', row.approvedLeave ? 'มี' : 'ไม่มี', row.changed ? 'ใช่' : 'ไม่']) } }] }
  } catch (error) {
    if (error instanceof RosterError) return { result: { error: error.status === 403 ? 'Access denied' : error.status === 409 ? 'Roster conflict or approved leave' : 'Invalid roster request' }, cards: [] }
    throw error
  }
}
