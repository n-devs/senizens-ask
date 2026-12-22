import { button, div, h2, p, small, span, strong, table, tbody, td, th, thead, tr } from '@elitjs/el'
import { ChevronRight, CalendarDays, CalendarCheck, Clock3, UserRound, CircleAlert } from 'lucide'
import { numberText } from '../../../../packages/contracts/ask.ts'
import { rosterShiftLabels, rosterShifts, rosterStateLabels, type RosterCell, type RosterMatrix, type RosterReport, type RosterRequest, type RosterShift, type RosterSummary } from '../../../../packages/contracts/roster.ts'
import { icon } from '../../shared/ui.ts'

export const shiftText = (shift: RosterShift | null) => shift ?? 'ยังไม่ได้จัด'
const badge = (shift: RosterShift | null) => span({ className: 'roster-shift roster-' + (shift ?? 'empty'), title: shift ? rosterShiftLabels[shift] : 'ยังไม่ได้จัดเวร' }, shift ?? '—')
const flags = (cell: RosterCell) => div({ className: 'roster-flags' }, cell.approvedLeave && span({ className: 'roster-leave' }, 'ลา'), cell.pending && span({ className: 'roster-pending' }, 'รอ'), cell.changed && span({ className: 'roster-changed', title: 'เวรที่อนุมัติการแก้ไขแล้ว' }, '✓'))
const workCount = (summary: RosterSummary) => summary.counts.D + summary.counts.N + summary.counts.M
export function matrixView(data: RosterMatrix, editable: boolean, open: (cell: RosterCell) => void, openDay: (date: string) => void) {
  const weekday = (date: string) => ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'][new Date(date + 'T00:00:00Z').getUTCDay()]
  return div({ className: 'ta-results roster-matrix' },
    div({ className: 'ta-results-header' }, div(h2('ตารางเวรรายเดือน'), small(editable ? 'เลือกช่องเวรเพื่อสร้างคำขอเปลี่ยนเวร' : 'ตารางเวรที่เผยแพร่แล้วตามสิทธิ์ของคุณ'))),
    div({ className: 'roster-legend' }, rosterShifts.map(shift => span(badge(shift), rosterShiftLabels[shift])), span(badge(null), 'ยังไม่ได้จัด'), span({ className: 'roster-leave' }, 'ลาอนุมัติ'), span({ className: 'roster-pending' }, 'รออนุมัติ')),
    data.employees.length ? div({ className: 'roster-scroll', tabindex: 0, 'aria-label': 'ตารางเวรรายเดือนของพนักงาน' }, table({ className: 'roster-grid' },
      thead(tr(th({ scope: 'col', className: 'roster-sticky' }, 'พนักงาน / แผนก'), data.days.map(date => th({ scope: 'col' },
        button({ type: 'button', className: 'roster-day-link', 'aria-label': 'ดูเวรวันที่ ' + date, onClick: () => openDay(date) }, strong(Number(date.slice(-2))), small(weekday(date))))))),
      tbody(data.employees.map(person => {
        const cells = new Map(person.cells.map(cell => [cell.date, cell]))
        return tr(th({ scope: 'row', className: 'roster-sticky' }, strong(person.id), small(person.department)), data.days.map(date => {
          const cell = cells.get(date)
          if (!cell) return td('—')
          const description = `${person.id} ${date}: ${shiftText(cell.shift)}${cell.approvedLeave ? ' มีวันลา' : ''}${cell.pending ? ' รออนุมัติ' : ''}`
          const contents = [badge(cell.shift), flags(cell)]
          return td({ className: cell.approvedLeave && cell.shift && cell.shift !== 'OFF' ? 'roster-conflict-cell' : '' }, editable && !cell.pending
            ? button({ type: 'button', className: 'roster-cell-button', 'aria-label': 'จัดเวร ' + description, onClick: () => open(cell) }, ...contents) : div({ title: description, className: 'roster-cell-read' }, ...contents))
        }))
      })))) : p({ className: 'ta-empty' }, 'ไม่พบพนักงานในขอบเขตที่เลือก'))
}
export function dailyView(data: RosterReport, editable: boolean, open: (cell: RosterCell) => void) {
  return div({ className: 'ta-results' }, div({ className: 'ta-results-header' }, div(h2('รายการเวร'), small(numberText(data.total) + ' วัน-คน · รวมช่องที่ยังไม่ได้จัด'))),
    data.rows.length ? div({ className: 'ta-table-wrap' }, table({ className: 'ta-table' },
      thead(tr(['วันที่', 'พนักงาน', 'แผนก', 'เวร', 'วันลา / สถานะ', 'จัดเวร'].map(name => th({ scope: 'col' }, name)))),
      tbody(data.rows.map(cell => tr(td(cell.date), td(strong(cell.id)), td(cell.department), td(badge(cell.shift)), td(flags(cell)),
        td(editable && !cell.pending ? button({ type: 'button', className: 'chip', onClick: () => open(cell) }, 'จัดเวร') : '—')))))) : p({ className: 'ta-empty' }, 'ไม่พบรายการตามตัวกรอง'))
}
export function dashboardView(data: RosterReport, selectDepartment: (department: string) => void, selectDate: (date: string) => void) {
  const metrics = [
    { title: 'พนักงาน', value: data.summary.people, symbol: UserRound }, { title: 'เวรทำงานที่จัดแล้ว', value: workCount(data.summary), symbol: CalendarCheck },
    { title: 'วันหยุด OFF', value: data.summary.counts.OFF, symbol: Clock3 }, { title: 'ยังไม่ได้จัดเวร', value: data.summary.missing, symbol: CalendarDays },
    { title: 'เวรตรงวันลาอนุมัติ', value: data.summary.leaveConflicts, symbol: CircleAlert },
  ]
  const statsCells = (summary: RosterSummary) => [...rosterShifts.map(shift => td(numberText(summary.counts[shift]))), td(numberText(summary.available.D + summary.available.N + summary.available.M)), td(numberText(summary.missing)), td(numberText(summary.leaveConflicts))]
  const summaryTable = (title: string, heading: string, rows: { name: string; summary: RosterSummary }[], click: (name: string) => void) => div({ className: 'ta-results' },
    div({ className: 'ta-results-header' }, div(h2(title), small('เวรที่พร้อมตามตารางไม่นับผู้มีวันลาอนุมัติ ไม่ใช่จำนวนคนที่มาทำงานจริง'))),
    div({ className: 'ta-table-wrap' }, table({ className: 'ta-table' }, thead(tr([heading, 'D', 'N', 'M', 'OFF', 'เวรพร้อมตามตาราง', 'ยังไม่ได้จัด', 'ตรงวันลา'].map(name => th({ scope: 'col' }, name)))),
      tbody(rows.map(row => tr(th({ scope: 'row' }, button({ type: 'button', className: 'ta-department-link', onClick: () => click(row.name) }, row.name, icon(ChevronRight, 14))), statsCells(row.summary)))))))
  return div(div({ className: 'ta-metrics' }, metrics.map(item => div({ className: 'ta-metric' }, span({ className: 'ta-metric-icon' }, icon(item.symbol, 20)), small(item.title), strong(numberText(item.value))))),
    summaryTable('สรุปเวรรายแผนก', 'แผนก', data.departments.map(row => ({ name: row.department, summary: row.summary })), selectDepartment),
    summaryTable('จำนวนเวรรายวัน', 'วันที่', data.daily.map(row => ({ name: row.date, summary: row.summary })), selectDate))
}
export function requestCard(request: RosterRequest, review: (request: RosterRequest) => void) {
  return div({ className: 'roster-request-card' }, div({ className: 'roster-request-main' },
    div({ className: 'roster-request-title' }, strong(request.employee), small(request.department + ' · ' + request.date), span({ className: 'roster-state ' + request.state }, rosterStateLabels[request.state])),
    div({ className: 'roster-change' }, badge(request.expected), icon(ChevronRight, 17), badge(request.shift)),
    p(request.reason), request.decisionNote && p({ className: 'roster-decision-note' }, 'ผลพิจารณา: ' + request.decisionNote),
    small('ส่ง ' + new Date(request.createdAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) + (request.decidedAt ? ' · ดำเนินการ ' + new Date(request.decidedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : ''))),
    (request.canDecide || request.canCancel) && button({ type: 'button', className: 'chip', onClick: () => review(request) }, request.canDecide ? 'พิจารณา' : 'ยกเลิกคำขอ'))
}
