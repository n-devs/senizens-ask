import { button, div, h2, p, small, span, strong, table, tbody, td, th, thead, tr } from '@elitjs/el'
import { CalendarCheck, CalendarDays, ClipboardCheck, Clock3, UserRound } from 'lucide'
import { leaveLabels, leaveStageLabels, type LeaveRecord, type LeaveReport } from '../../../../packages/contracts/leave.ts'
import { icon } from '../../shared/ui.ts'

export const leaveStatus = (row: LeaveRecord) => row.source === 'request' && row.state === 'pending' ? leaveStageLabels[row.stage] : leaveLabels[row.state]
const badge = (row: LeaveRecord) => span({ className: 'ta-status ' + ({ approved: 'good', pending: 'late', rejected: 'warn', cancelled: 'neutral', unknown: 'neutral' })[row.state] }, leaveStatus(row))
export function leaveDashboard(data: LeaveReport, selectDepartment: (department: string) => void) {
  const s = data.summary
  const metrics = [
    { name: 'ใบลาทั้งหมด', value: s.applications, symbol: CalendarDays }, { name: 'อนุมัติแล้ว', value: s.approved, symbol: ClipboardCheck },
    { name: 'วันลาอนุมัติ (วัน-คน)', value: s.approvedDays, symbol: CalendarCheck }, { name: 'รอพิจารณา', value: s.pending, symbol: Clock3 },
    { name: 'พนักงานที่ลาอนุมัติ', value: s.people, symbol: UserRound },
  ]
  return div(div({ className: 'ta-metrics' }, metrics.map(item => div({ className: 'ta-metric' }, span({ className: 'ta-metric-icon good' }, icon(item.symbol, 20)), small(item.name), strong(item.value)))),
    div({ className: 'ta-results' }, div({ className: 'ta-results-header' }, div(h2('สรุปตามแผนก'), small('วันปฏิทินไม่ซ้ำต่อคนในช่วงเดือนที่เลือก'))),
      data.departments.length ? div({ className: 'ta-table-wrap' }, table({ className: 'ta-table' },
        thead(tr(['แผนก', 'อนุมัติแล้ว', 'วัน-คน', 'รอพิจารณา', 'ไม่อนุมัติ', 'ยกเลิก'].map(name => th({ scope: 'col' }, name)))),
        tbody(data.departments.map(row => tr(td(button({ className: 'chip', onClick: () => selectDepartment(row.department) }, row.department)), td(row.summary.approved), td(row.summary.approvedDays), td(row.summary.pending), td(row.summary.rejected), td(row.summary.cancelled)))))) : p({ className: 'ta-empty' }, 'ไม่มีใบลาในช่วงที่เลือก')))
}
export function leaveCalendar(data: LeaveReport, open: (date: string) => void) {
  const padding = new Date(data.month + '-01T00:00:00Z').getUTCDay()
  return div({ className: 'ta-results' }, div({ className: 'ta-results-header' }, div(h2('ปฏิทินวันลา'), small('เลือกวันที่เพื่อดูรายการ · คนลาอนุมัติ / รอพิจารณา'))),
    div({ className: 'ta-calendar-scroll' }, div({ className: 'ta-calendar-grid leave-calendar' }, ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'].map(day => div({ className: 'ta-calendar-weekday' }, day)),
      Array.from({ length: padding }, () => div({ className: 'ta-calendar-blank' })), data.daily.map(day => button({ className: 'ta-calendar-day', type: 'button', onClick: () => open(day.date),
        'aria-label': day.date + ' อนุมัติ ' + day.people + ' คน รอ ' + day.pending + ' คน' }, strong(day.date.slice(-2)), day.people > 0 && span({ className: 'ta-status good' }, 'อนุมัติ ' + day.people + ' คน'),
        day.pending > 0 && span({ className: 'ta-status late' }, 'รอ ' + day.pending + ' คน'), !day.people && !day.pending && small('—'))))))
}
export function leaveTable(data: LeaveReport, title: string, review: (row: LeaveRecord) => void) {
  return div({ className: 'ta-results' }, div({ className: 'ta-results-header' }, div(h2(title), small(data.total + ' รายการ'))),
    data.rows.length ? div({ className: 'ta-table-wrap' }, table({ className: 'ta-table' },
      thead(tr(['พนักงาน / แผนก', 'ประเภท', 'เริ่มลา', 'สิ้นสุด', 'วัน', 'สถานะ', 'แหล่งข้อมูล', 'รายละเอียด'].map(name => th({ scope: 'col' }, name)))),
      tbody(data.rows.map(row => tr(td(strong(row.employee), div(small(row.department))), td(row.type), td(row.startsOn), td(row.endsOn), td(row.days), td(badge(row)),
        td(row.source === 'import' ? 'นำเข้า' : 'คำขอใหม่'), td(row.source === 'request' ? button({ type: 'button', className: 'chip', onClick: () => review(row) }, row.canDecide ? 'พิจารณา' : row.canCancel ? 'จัดการ' : 'ดูรายละเอียด') : '—'))))))
      : p({ className: 'ta-empty' }, 'ไม่พบรายการใบลาตามตัวกรอง'))
}
