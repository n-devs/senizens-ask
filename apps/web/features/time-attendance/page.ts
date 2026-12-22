import { render } from '@elitjs/dom'
import { button, div, h1, h2, input, label, option, p, select, small, span, strong, table, tbody, td, th, thead, tr } from '@elitjs/el'
import { CalendarClock, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Clock3, Database, LogOut, MessageSquareText, Puzzle, RefreshCw, Timer, Users } from 'lucide'
import { roleLabels, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { monthLabel, numberText } from '../../../../packages/contracts/ask.ts'
import { pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { timeAttendanceNote, timeStatuses, timeStatusLabels, timeShiftLabels, type TimeAttendanceDay, type TimeAttendanceQuery, type TimeAttendanceReport, type TimeAttendanceScope, type TimeStatus } from '../../../../packages/contracts/time-attendance.ts'
import { ApiError, loadTimeAttendance, loadTimeAttendanceReport } from '../../shared/api.ts'
import { action, brand, icon } from '../../shared/ui.ts'
import { signOut } from '../auth/login.ts'
import { calendarView, departmentView, isAttendanceView, viewSwitch, type AttendanceView } from './views.ts'

const pageSize = 30
const dayKey = (row: TimeAttendanceDay) => row.id + ':' + row.date
const clock = (time: string | null, date: string) => time ? time.slice(11, 19) + (time.slice(0, 10) !== date ? ' +1' : '') : '—'
const duration = (minutes: number | null) => minutes === null ? '—' : Math.floor(minutes / 60) + ' ชม. ' + minutes % 60 + ' นาที'
const dates = (month: string) => {
  const [year, num] = month.split('-').map(Number)
  return { min: month + '-01', max: new Date(Date.UTC(year, num, 0)).toISOString().slice(0, 10) }
}
const statusTone = (status: TimeStatus) => ['present', 'off-work'].includes(status) ? 'good'
  : ['review', 'no-scan'].includes(status) ? 'warn' : ['late', 'early', 'late-early'].includes(status) ? 'late' : 'neutral'
const statusPill = (status: TimeStatus) => span({ className: 'ta-status ' + statusTone(status) }, timeStatusLabels[status])
const chatHref = '/?agentPlugin=time-attendance'
const openChat = () => (document.documentElement.classList.contains('embedded') ? window.top ?? window : window).location.href = chatHref

export async function showTimeAttendance(user: UserProfile) {
  let scope: TimeAttendanceScope | undefined, report: TimeAttendanceReport | undefined
  const initialView = new URLSearchParams(location.search).get('view')
  let view: AttendanceView = isAttendanceView(initialView) ? initialView : 'overview'
  let query: TimeAttendanceQuery = { limit: pageSize, offset: 0 }
  let error = '', busy = true, expanded = ''
  let sequence = 0

  async function load() {
    if (!scope?.months.length) { busy = false; paint(); return }
    const requestId = ++sequence
    busy = true; error = ''; expanded = ''; report = undefined; paint()
    try {
      const data = await loadTimeAttendanceReport(query)
      if (requestId === sequence) report = data
    } catch (failure) {
      if (requestId === sequence) error = failure instanceof ApiError && failure.status === 403
        ? 'คุณไม่มีสิทธิ์เข้าถึงข้อมูลที่เลือก หรือ Plugin ถูกปิดใช้งาน' : 'โหลดรายงานไม่สำเร็จ กรุณาลองอีกครั้ง'
    } finally {
      if (requestId === sequence) { busy = false; paint() }
    }
  }
  async function refresh() {
    ++sequence; busy = true; error = ''; report = undefined; paint()
    try {
      scope = await loadTimeAttendance()
      const month = query.month && scope.months.includes(query.month) ? query.month : scope.months.at(-1)
      query = { ...query, month, date: month === query.month ? query.date : undefined, offset: 0,
        department: scope.departments.includes(query.department ?? '') ? query.department : undefined,
        employee: scope.employees.some(person => person.id === query.employee) ? query.employee : undefined }
      if (!month) { busy = false; paint(); return }
      await load()
    } catch (failure) {
      error = failure instanceof ApiError && failure.status === 403 ? 'Super Admin ยังไม่ได้เปิดสิทธิ์ Plugin นี้' : 'เชื่อมต่อแหล่งข้อมูลลงเวลาไม่สำเร็จ'
      busy = false; paint()
    }
  }

  function update(values: Partial<TimeAttendanceQuery>) {
    query = { ...query, ...values, offset: 0 }
    void load()
  }
  function chooseView(next: AttendanceView) {
    if (next === view) return
    view = next; expanded = ''
    if (next === 'calendar' && query.date) update({ date: undefined })
    else paint()
  }
  function openRecords(values: Partial<TimeAttendanceQuery>) {
    view = 'records'; update(values)
  }
  const field = (name: string, data: { value: string; text: string }[], value: string | undefined, onChange: (value: string) => void) =>
    label({ className: 'ta-field' }, span(name), select({ 'aria-label': name, disabled: !scope,
      onChange: (event: Event) => onChange((event.currentTarget as HTMLSelectElement).value) },
      data.map(item => option({ value: item.value, selected: item.value === (value ?? '') }, item.text))))
  function filters() {
    if (!scope?.months.length) return null
    const selectedPeople = scope.employees.filter(person => !query.department || person.department === query.department)
    return div({ className: 'ta-filter-panel' },
      div({ className: 'ta-filters' },
        field('เดือน', scope.months.toReversed().map(month => ({ value: month, text: monthLabel(month, true) })), query.month, month => update({ month, date: undefined })),
        view !== 'calendar' && label({ className: 'ta-field' }, span('วันที่ (ไม่บังคับ)'), input({ type: 'date', 'aria-label': 'วันที่', value: query.date ?? '', ...dates(query.month!),
          onChange: (event: Event) => update({ date: (event.currentTarget as HTMLInputElement).value || undefined }) })),
        field('แผนก', [{ value: '', text: 'ทุกแผนกที่มีสิทธิ์' }, ...scope.departments.map(department => ({ value: department, text: department }))],
          query.department, department => update({ department: department || undefined, employee: undefined })),
        field('พนักงาน', [{ value: '', text: 'ทุกคนที่มีสิทธิ์' }, ...selectedPeople.map(person => ({ value: person.id, text: person.id }))],
          query.employee, employee => update({ employee: employee || undefined })),
        field('สถานะ', [{ value: '', text: 'ทุกสถานะ' }, ...timeStatuses.map(status => ({ value: status, text: timeStatusLabels[status] }))],
          query.status, status => update({ status: status as TimeStatus || undefined })),
      ),
      div({ className: 'ta-filter-actions' }, label({ className: 'ta-toggle' }, input({ type: 'checkbox', checked: query.exceptions ?? false,
        onChange: (event: Event) => update({ exceptions: (event.currentTarget as HTMLInputElement).checked, status: undefined }) }), 'เฉพาะรายการผิดปกติ'),
        button({ type: 'button', className: 'chip', onClick: () => update({ date: undefined, department: undefined, employee: undefined, status: undefined, exceptions: false }) }, 'ล้างตัวกรอง')),
    )
  }

  function overview(data: TimeAttendanceReport) {
    const { summary } = data
    const metrics = [
      { name: 'เวรตามตาราง', count: summary.scheduled, symbol: CalendarClock, tone: '' },
      { name: 'จับคู่เข้า–ออกได้', count: summary.paired, symbol: Clock3, tone: 'good' },
      { name: 'มาสาย', count: summary.late, symbol: Timer, tone: 'late' },
      { name: 'ออกก่อน', count: summary.early, symbol: Timer, tone: 'late' },
      { name: 'ต้องตรวจสอบ / ไม่พบสแกน', count: summary.counts.review + summary.counts['no-scan'], symbol: CircleAlert, tone: 'warn' },
    ]
    return div({ className: 'ta-overview' },
      div({ className: 'ta-section-heading' }, h2('ภาพรวมการลงเวลา'), small(numberText(summary.people) + ' คน · ' + monthLabel(data.month, true) + ' · ตามตัวกรอง')),
      div({ className: 'ta-metrics' }, metrics.map(item => div({ className: 'ta-metric' },
        span({ className: 'ta-metric-icon ' + item.tone }, icon(item.symbol, 20)), small(item.name), strong(numberText(item.count)), small('เวร')))),
      data.total > 0 && div({ className: 'ta-distribution' },
        div({ className: 'ta-status-bar', 'aria-label': 'สัดส่วนสถานะลงเวลา' }, timeStatuses.filter(status => summary.counts[status] > 0).map(status =>
          span({ className: 'ta-segment ' + status, style: 'flex-grow:' + summary.counts[status], title: timeStatusLabels[status] + ' ' + summary.counts[status] }))),
        div({ className: 'ta-legend' }, timeStatuses.filter(status => summary.counts[status] > 0).map(status =>
          span(span({ className: 'ta-dot ' + status }), timeStatusLabels[status], strong(numberText(summary.counts[status]))))),
      ),
    )
  }

  function details(row: TimeAttendanceDay) {
    return div({ className: 'ta-detail' },
      div({ className: 'ta-detail-facts' },
        div(small('ช่วงเวลาตามเวร'), strong(row.observed ? timeShiftLabels[row.observed] : row.planned ? timeShiftLabels[row.planned] : 'ไม่มีตารางเวร')),
        div(small('เวลาระหว่างสแกน (ไม่หักพัก)'), strong(duration(row.elapsedMinutes))),
        div(small('OT ที่ระบบคำนวณยืนยันแล้ว'), strong(row.otHours === null ? '—' : numberText(row.otHours) + ' ชม.')),
        div(small('ใบลาอนุมัติแล้ว'), strong(row.approvedLeave ? 'มี' : 'ไม่มี')),
        div(small('จำนวนสแกนหลังรวมซ้ำ'), strong(numberText(row.scanCount)))),
      row.note && p({ className: 'ta-detail-note' }, icon(CircleAlert, 16), row.note),
      small('เวลาสแกนดิบหลังรวมรายการซ้ำ (เวลาในไฟล์)'),
      div({ className: 'ta-scans' }, row.scans.length ? row.scans.map(item => span(item.replace('T', ' '))) : span('ไม่พบข้อมูล'),
        row.scanCount > row.scans.length && small('แสดง ' + row.scans.length + ' จาก ' + row.scanCount + ' รายการ')),
    )
  }

  function results(data: TimeAttendanceReport) {
    const range = numberText(data.offset + 1) + '–' + numberText(Math.min(data.offset + data.limit, data.total))
    return div({ className: 'ta-results' },
      div({ className: 'ta-results-header' }, div(h2('รายการเข้า–ออกงาน'), small(data.total ? numberText(data.total) + ' รายการ · วันที่เริ่มเวร' : 'ไม่พบรายการตามตัวกรอง')),
        action('chip', 'รีเฟรชรายงาน', () => void refresh(), icon(RefreshCw, 15), 'รีเฟรช')),
      data.rows.length ? div({ className: 'ta-table-wrap', tabindex: 0, 'aria-label': 'ตารางเวลาการเข้าออกงาน' }, table({ className: 'ta-table' },
        thead(tr(['วันที่', 'พนักงาน / แผนก', 'เวร', 'เวลาเข้า', 'เวลาออก', 'สาย', 'ออกก่อน', 'สถานะ', 'รายละเอียด'].map(name => th({ scope: 'col' }, name)))),
        tbody(data.rows.map(row => [
          tr({ className: expanded === dayKey(row) ? 'selected' : '' },
            td(row.date), td(strong(row.id), small(row.department)), td(span({ className: 'ta-shift' }, row.planned ?? '—')),
            td({ className: 'ta-clock' }, clock(row.entry, row.date)), td({ className: 'ta-clock' }, clock(row.exit, row.date)),
            td(row.lateMinutes === null ? '—' : row.lateMinutes + ' นาที'), td(row.earlyMinutes === null ? '—' : row.earlyMinutes + ' นาที'),
            td(statusPill(row.status)),
            td(button({ type: 'button', className: 'square ta-expand' + (expanded === dayKey(row) ? ' opened' : ''), 'aria-label': 'รายละเอียด ' + row.id + ' ' + row.date,
              'aria-expanded': expanded === dayKey(row), onClick: () => { expanded = expanded === dayKey(row) ? '' : dayKey(row); paint() } }, icon(ChevronDown, 18)))),
          expanded === dayKey(row) && tr(td({ colspan: 9 }, details(row))),
        ])),
      )) : p({ className: 'ta-empty' }, 'ลองเลือกช่วงเวลา แผนก หรือสถานะอื่น'),
      data.total > 0 && div({ className: 'ta-pagination' }, small(range + ' จาก ' + numberText(data.total)),
        button({ type: 'button', className: 'chip', disabled: data.offset === 0, onClick: () => { query.offset = Math.max(0, data.offset - data.limit); void load() } }, icon(ChevronLeft, 16), 'ก่อนหน้า'),
        button({ type: 'button', className: 'chip', disabled: data.offset + data.limit >= data.total, onClick: () => { query.offset = data.offset + data.limit; void load() } }, 'ถัดไป', icon(ChevronRight, 16))),
    )
  }

  function paint() {
    render('#app', div({ className: 'admin-page ta-page' },
      div({ className: 'admin-header' }, brand(), div({ className: 'admin-actions' },
        action('chip', 'กลับ Plugins', () => { location.href = pluginsHref }, icon(Puzzle, 17), 'Plugins'),
        action('chip', 'ออกจากระบบ', () => void signOut(), icon(LogOut, 17), 'ออกจากระบบ'))),
      div({ className: 'ta-heading' }, div({ className: 'admin-heading' }, span({ className: 'auth-icon ta-icon' }, icon(CalendarClock, 27)),
        div(h1('Time Attendance System'), p('รายงานการลงเวลาเข้า–ออกงาน · ' + roleLabels[user.role]))),
        action('plugin-primary', 'ถาม AI Agent เกี่ยวกับการลงเวลา', openChat, icon(MessageSquareText, 17), 'ถาม AI Agent')),
      div({ className: 'ta-source' }, span(icon(Database, 15), 'PostgreSQL · อ่านอย่างเดียว'), scope?.coverage && span(icon(CalendarClock, 15), 'ช่วงข้อมูลสแกน ' + scope.coverage.from + ' ถึง ' + scope.coverage.through),
        scope && span(icon(Users, 15), numberText(scope.employees.length) + ' คนในขอบเขตสิทธิ์')),
      viewSwitch(view, chooseView),
      filters(),
      error && div({ className: 'ta-error', role: 'alert' }, p(error), action('chip', 'ลองอีกครั้ง', () => void refresh(), icon(RefreshCw, 16), 'ลองอีกครั้ง')),
      busy && p({ className: 'ta-loading', role: 'status' }, 'กำลังอ่านข้อมูลลงเวลา…'),
      !busy && !error && !report && p({ className: 'ta-empty' }, 'ยังไม่มีข้อมูลลงเวลาในขอบเขตสิทธิ์ของคุณ'),
      report && (view === 'overview' ? [overview(report), departmentView(report, department => openRecords({ department, employee: undefined }))]
        : view === 'calendar' ? calendarView(report, date => openRecords({ date })) : results(report)),
      small({ className: 'ta-method' }, timeAttendanceNote),
    ))
  }
  paint()
  await refresh()
}
