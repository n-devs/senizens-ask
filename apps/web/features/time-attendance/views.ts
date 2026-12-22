import { button, div, h2, p, small, span, strong, table, tbody, td, th, thead, tr } from '@elitjs/el'
import { CalendarDays, CalendarClock, ChartColumn, ChevronRight, List } from 'lucide'
import { monthLabel, numberText } from '../../../../packages/contracts/ask.ts'
import { timeStatusLabels, timeStatuses, type TimeAttendanceReport } from '../../../../packages/contracts/time-attendance.ts'
import { icon } from '../../shared/ui.ts'

export const attendanceViews = [
  { id: 'overview', label: 'Dashboard', symbol: ChartColumn },
  { id: 'calendar', label: 'ปฏิทินรายเดือน', symbol: CalendarDays },
  { id: 'records', label: 'รายการลงเวลา', symbol: List },
] as const
export type AttendanceView = typeof attendanceViews[number]['id']
export const isAttendanceView = (value: string | null): value is AttendanceView => attendanceViews.some(view => view.id === value)

export function viewSwitch(current: AttendanceView, choose: (view: AttendanceView) => void) {
  return div({ className: 'ta-view-switch', role: 'group', 'aria-label': 'มุมมองรายงานลงเวลา' }, attendanceViews.map(view =>
    button({ type: 'button', className: 'ta-view-button' + (current === view.id ? ' active' : ''), 'aria-pressed': current === view.id,
      onClick: () => choose(view.id) }, icon(view.symbol, 17), span(view.label))))
}

export function calendarView(data: TimeAttendanceReport, selectDate: (date: string) => void) {
  const [year, month] = data.month.split('-').map(Number)
  const dayCount = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7
  const byDay = new Map(data.daily.map(day => [day.date, day]))
  const blank = () => div({ className: 'ta-calendar-blank', 'aria-hidden': 'true' })
  const dayCell = (number: number) => {
    const date = `${data.month}-${String(number).padStart(2, '0')}`
    const day = byDay.get(date)
    const statuses = day ? timeStatuses.filter(status => day.summary.counts[status] > 0) : []
    const detail = day ? statuses.map(status => timeStatusLabels[status] + ' ' + day.summary.counts[status]).join(', ') : 'ไม่มีรายการตามตัวกรอง'
    return button({ type: 'button', className: 'ta-calendar-day' + (day?.summary.exceptions ? ' has-exception' : ''),
      'aria-label': date + ' · ' + detail + ' · ดูรายการลงเวลา', onClick: () => selectDate(date) },
      div({ className: 'ta-calendar-date' }, strong(number), day && small(numberText(day.total) + ' รายการ')),
      day ? div({ className: 'ta-calendar-statuses' }, statuses.map(status => span({ className: 'ta-calendar-status' },
        span({ className: 'ta-dot ' + status }), span(timeStatusLabels[status]), strong(numberText(day.summary.counts[status]))))) : small('ไม่มีรายการ'))
  }
  return div({ className: 'ta-calendar ta-results' },
    div({ className: 'ta-results-header' }, div(h2(monthLabel(data.month, true)), small('เลือกวันที่เพื่อดูรายละเอียดเข้า–ออกงานของวันนั้น')),
      div({ className: 'ta-calendar-key' }, icon(CalendarClock, 16), span(numberText(data.total) + ' รายการ'))),
    div({ className: 'ta-calendar-scroll', tabindex: 0, 'aria-label': 'ปฏิทินลงเวลารายเดือน' },
      div({ className: 'ta-calendar-grid' },
        ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์', 'อาทิตย์'].map(day => div({ className: 'ta-calendar-weekday' }, day)),
        Array.from({ length: firstWeekday }, blank),
        Array.from({ length: dayCount }, (_, index) => dayCell(index + 1)),
        Array.from({ length: (7 - (firstWeekday + dayCount) % 7) % 7 }, blank))),
    p({ className: 'ta-calendar-caption' }, 'กรอบสีส้มหมายถึงมีรายการมาสาย ออกก่อน หรือรายการที่ต้องตรวจสอบ (รวมไม่พบสแกน)'))
}

export function departmentView(data: TimeAttendanceReport, selectDepartment: (department: string) => void) {
  return div({ className: 'ta-results ta-departments' },
    div({ className: 'ta-results-header' }, div(h2('สรุปรายแผนก'), small('เลือกแผนกเพื่อเปิดรายการลงเวลา'))),
    data.departments.length ? div({ className: 'ta-table-wrap', tabindex: 0, 'aria-label': 'สรุปลงเวลารายแผนก' }, table({ className: 'ta-table' },
      thead(tr(['แผนก', 'พนักงาน', 'เวรตามตาราง', 'จับคู่เข้า–ออกได้', 'มาสาย', 'ออกก่อน', 'ต้องตรวจสอบ / ไม่พบสแกน'].map(text => th({ scope: 'col' }, text)))),
      tbody(data.departments.map(({ department, summary }) => tr(
        td(button({ type: 'button', className: 'ta-department-link', onClick: () => selectDepartment(department) }, department, icon(ChevronRight, 14))),
        td(numberText(summary.people)), td(numberText(summary.scheduled)), td(numberText(summary.paired)),
        td(numberText(summary.late)), td(numberText(summary.early)), td(numberText(summary.counts.review + summary.counts['no-scan'])))))))
      : p({ className: 'ta-empty' }, 'ไม่พบรายการตามตัวกรอง'))
}
