import { render } from '@elitjs/dom'
import { button, div, form, h1, h2, input, label, option, p, select, small, span, strong, textarea } from '@elitjs/el'
import { CalendarOff, CalendarDays, ChartColumn, ClipboardCheck, ChevronLeft, ChevronRight, Database, LogOut, MessageSquareText, Plus, Puzzle, RefreshCw, X, List } from 'lucide'
import { roleLabels, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { leaveLabels, leaveNote, leaveStates, leaveTypes, leaveStageLabels, type LeaveDraft, type LeaveInput, type LeaveQuery, type LeaveRecord, type LeaveReport, type LeaveScope, type LeaveStage, type LeaveState, type LeaveType } from '../../../../packages/contracts/leave.ts'
import { pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { ApiError, decideLeaveRequest, loadLeave, loadLeaveReport, prepareLeaveRequest, submitLeaveRequest } from '../../shared/api.ts'
import { action, brand, icon } from '../../shared/ui.ts'
import { signOut } from '../auth/login.ts'
import { leaveCalendar, leaveDashboard, leaveStatus, leaveTable } from './views.ts'

const tabs = [{ id: 'dashboard', title: 'Dashboard', symbol: ChartColumn }, { id: 'calendar', title: 'ปฏิทิน', symbol: CalendarDays },
  { id: 'list', title: 'รายการใบลา', symbol: List }, { id: 'requests', title: 'คำขอ / อนุมัติ', symbol: ClipboardCheck }] as const
type View = typeof tabs[number]['id']
const errText = (error: unknown) => error instanceof ApiError && error.status === 403 ? 'ไม่มีสิทธิ์ดำเนินการ หรือ Plugin ถูกปิดใช้งาน'
  : error instanceof ApiError && error.status === 409 ? 'มีใบลาซ้ำหรือคำขอเปลี่ยนสถานะแล้ว กรุณารีเฟรช' : error instanceof ApiError && error.status === 400 ? 'กรุณาตรวจสอบประเภทและวันที่ลา (ไม่เกิน 90 วัน)' : 'ไม่สามารถโหลดหรือบันทึกข้อมูลได้'

export async function showLeave(user: UserProfile, initialDraft?: LeaveDraft) {
  let scope: LeaveScope | undefined, report: LeaveReport | undefined, view: View = 'dashboard'
  let query: LeaveQuery = { limit: 20, offset: 0 }, draft = initialDraft, edit: LeaveInput | undefined, selected: LeaveRecord | undefined
  let busy = false, saving = false, error = '', message = '', note = '', seq = 0
  const clear = () => { draft = undefined; edit = undefined; selected = undefined; note = '' }
  async function load() {
    const revision = ++seq; busy = true; report = undefined; error = ''; paint()
    try { const data = await loadLeaveReport({ ...query, source: view === 'requests' ? 'request' : undefined }); if (revision === seq) report = data }
    catch (e) { if (revision === seq) error = errText(e) }
    finally { if (revision === seq) { busy = false; paint() } }
  }
  async function refresh() {
    busy = true; error = ''; paint()
    try { scope = await loadLeave(); query.month ??= draft?.startsOn.slice(0, 7) ?? scope.month; await load() }
    catch (e) { error = errText(e); busy = false; paint() }
  }
  function update(changes: Partial<LeaveQuery>, next = view) {
    if (saving) return
    clear(); view = next; message = ''; query = { ...query, ...changes, offset: 0 }; void load()
  }
  const begin = () => { clear(); const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }); edit = { startsOn: date, endsOn: date, type: 'พักร้อน' }; paint() }
  async function perform(run: () => Promise<void>) {
    if (saving) return
    saving = true; error = ''; paint()
    try { await run() } catch (e) { error = errText(e) } finally { saving = false; paint() }
  }
  async function submit() {
    if (!draft || !scope?.applicant) return
    await perform(async () => {
      const row = await submitLeaveRequest(draft!); clear(); view = 'requests'; query = { month: row.startsOn.slice(0, 7), limit: 20, offset: 0 }
      message = 'ส่งใบลาแล้ว · รอหัวหน้าแผนกพิจารณา'; await load()
    })
  }
  async function decide(decision: 'approved' | 'rejected' | 'cancelled') {
    if (!selected || (decision === 'cancelled' ? !selected.canCancel : !selected.canDecide)) return
    if (decision === 'rejected' && !note.trim()) { error = 'กรุณาระบุเหตุผลที่ไม่อนุมัติ'; paint(); return }
    await perform(async () => { const row = await decideLeaveRequest(selected!.id, decision, decision === 'rejected' ? note : ''); clear(); message = 'บันทึกผลแล้ว · ' + leaveStatus(row); await load() })
  }
  const choice = (title: string, values: { value: string; text: string }[], value: string | undefined, change: (value: string) => void) => label({ className: 'ta-field' }, span(title),
    select({ 'aria-label': title, disabled: saving, onChange: (e: Event) => change((e.currentTarget as HTMLSelectElement).value) }, values.map(item => option({ value: item.value, selected: item.value === (value ?? '') }, item.text))))
  const dateInput = (title: string, value: string, change: (value: string) => void) => label({ className: 'ta-field' }, span(title), input({ type: 'date', value, required: true, disabled: saving, onChange: (e: Event) => change((e.currentTarget as HTMLInputElement).value) }))
  function filters() {
    if (!scope) return null
    return div({ className: 'ta-filter-panel' }, div({ className: 'ta-filters roster-filters' },
      label({ className: 'ta-field' }, span('เดือน'), input({ type: 'month', value: query.month ?? '', min: '2000-01', max: '2100-12', disabled: saving, onChange: (e: Event) => { const month = (e.currentTarget as HTMLInputElement).value; if (month) update({ month, date: undefined }) } })),
      choice('แผนก', [{ value: '', text: 'ทุกแผนกที่มีสิทธิ์' }, ...scope.departments.map(value => ({ value, text: value }))], query.department, value => update({ department: value || undefined, employee: undefined })),
      choice('พนักงาน', [{ value: '', text: 'ทุกคนที่มีสิทธิ์' }, ...scope.employees.filter(row => !query.department || query.department === row.department).map(row => ({ value: row.id, text: row.id }))], query.employee, value => update({ employee: value || undefined })),
      view !== 'calendar' && choice('สถานะ', [{ value: '', text: 'ทุกสถานะ' }, ...leaveStates.map(value => ({ value, text: leaveLabels[value] }))], query.state, value => update({ state: value as LeaveState || undefined })),
      view === 'requests' && choice('ขั้นตอน', [{ value: '', text: 'ทุกขั้นตอน' }, ...Object.entries(leaveStageLabels).map(([value, text]) => ({ value, text }))], query.stage, value => update({ stage: value as LeaveStage || undefined }))),
      div({ className: 'roster-actions leave-actions' }, query.date && action('chip', 'ล้างวันที่', () => update({ date: undefined }), 'วันที่ ' + query.date, icon(X, 14)),
        action('chip', 'รีเฟรชใบลา', () => { if (!saving) void refresh() }, icon(RefreshCw, 15), 'รีเฟรช'),
        scope.applicant && button({ type: 'button', className: 'plugin-primary', disabled: saving, onClick: begin }, icon(Plus, 17), 'ยื่นใบลา')))
  }
  function editor() {
    if (!edit && !draft && !selected) return null
    return div({ className: 'roster-editor', id: 'leave-editor' }, div({ className: 'ta-results-header' }, h2(edit ? 'ยื่นใบลา' : draft ? 'ตรวจสอบร่างใบลา' : 'รายละเอียดคำขอ'),
      button({ className: 'chip', disabled: saving, 'aria-label': 'ปิดรายละเอียด', onClick: () => { clear(); paint() } }, icon(X, 17))),
      edit && form({ onSubmit: (e: Event) => { e.preventDefault(); void perform(async () => { draft = await prepareLeaveRequest(edit!); edit = undefined }) } },
        div({ className: 'ta-filters roster-filters' }, choice('ประเภทใบลา', leaveTypes.map(value => ({ value, text: value })), edit.type, value => { edit!.type = value as LeaveType }),
          dateInput('วันเริ่มลา', edit.startsOn, value => { edit!.startsOn = value }), dateInput('วันสิ้นสุด', edit.endsOn, value => { edit!.endsOn = value })),
        button({ type: 'submit', className: 'plugin-primary', disabled: saving }, 'ตรวจสอบคำขอ')),
      draft && div({ className: 'roster-review' }, strong(draft.employee + ' · ' + draft.department), p(draft.type + ' · ' + draft.startsOn + ' ถึง ' + draft.endsOn + ' · ' + draft.days + ' วันปฏิทิน'),
        small('ต้องผ่านหัวหน้าแผนกและ HR ตามลำดับ ยังไม่ได้ส่งคำขอ'), button({ className: 'plugin-primary', disabled: saving || !scope?.applicant, onClick: () => void submit() }, 'ยืนยันส่งใบลา')),
      selected && div({ className: 'roster-review' }, strong(selected.employee + ' · ' + selected.department), p(selected.type + ' · ' + selected.startsOn + ' ถึง ' + selected.endsOn),
        div({ className: 'leave-workflow' }, span('1. ยื่นใบลา'), span(selected.managerAt ? '✓ หัวหน้าแผนกผ่านแล้ว' : '2. หัวหน้าแผนก'), span(selected.state === 'approved' ? '✓ HR อนุมัติแล้ว' : '3. HR อนุมัติ')),
        p(leaveStatus(selected)), selected.managerAt && small('ผ่านหัวหน้าแผนก: ' + new Date(selected.managerAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })),
        selected.createdAt && small('ยื่นเมื่อ: ' + new Date(selected.createdAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })),
        selected.decidedAt && small('สิ้นสุดเมื่อ: ' + new Date(selected.decidedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })),
        selected.decisionNote && p('หมายเหตุ: ' + selected.decisionNote),
        selected.canDecide && label({ className: 'ta-field roster-reason' }, span('เหตุผลเมื่อไม่อนุมัติ (ไม่ใส่ข้อมูลสุขภาพ)'), textarea({ maxlength: 300, value: note, disabled: saving, onInput: (e: Event) => { note = (e.currentTarget as HTMLTextAreaElement).value } })),
        div({ className: 'roster-actions' }, selected.canDecide && button({ className: 'plugin-primary', disabled: saving, onClick: () => void decide('approved') }, selected.stage === 'manager' ? 'ผ่านและส่ง HR' : 'อนุมัติขั้นสุดท้าย'),
          selected.canDecide && button({ className: 'chip', disabled: saving, onClick: () => void decide('rejected') }, 'ไม่อนุมัติ'),
          selected.canCancel && button({ className: 'chip', disabled: saving, onClick: () => void decide('cancelled') }, 'ยืนยันยกเลิกใบลา'))))
  }
  function pagination(data: LeaveReport) {
    const step = (delta: number) => { clear(); query.offset = Math.max(0, data.offset + delta); void load() }
    return data.total > data.limit && div({ className: 'ta-pagination' }, small((data.offset + 1) + '–' + Math.min(data.offset + data.limit, data.total) + ' จาก ' + data.total),
      button({ className: 'chip', disabled: saving || data.offset === 0, onClick: () => step(-data.limit) }, icon(ChevronLeft, 16), 'ก่อนหน้า'),
      button({ className: 'chip', disabled: saving || data.offset + data.limit >= data.total, onClick: () => step(data.limit) }, 'ถัดไป', icon(ChevronRight, 16)))
  }
  function paint() {
    render('#app', div({ className: 'admin-page ta-page leave-page' }, div({ className: 'admin-header' }, brand(), div({ className: 'admin-actions' },
      action('chip', 'กลับ Plugins', () => { location.href = pluginsHref }, icon(Puzzle, 17), 'Plugins'), action('chip', 'ออกจากระบบ', () => void signOut(), icon(LogOut, 17), 'ออกจากระบบ'))),
      div({ className: 'ta-heading' }, div({ className: 'admin-heading' }, span({ className: 'auth-icon leave-icon' }, icon(CalendarOff, 27)), div(h1('Leave Management System'), p('จัดการใบลาและอนุมัติสองขั้นตอน · ' + roleLabels[user.role]))),
        action('plugin-primary', 'ถาม AI Agent เกี่ยวกับใบลา', () => { (window.top ?? window).location.href = '/?agentPlugin=leave-management' }, icon(MessageSquareText, 17), 'ถาม AI Agent')),
      div({ className: 'ta-source' }, span(icon(Database, 15), 'PostgreSQL · แยกจากระบบ OT และ Roster'), scope && span(scope.employees.length + ' คนในขอบเขตสิทธิ์')),
      div({ className: 'ta-view-switch', role: 'group', 'aria-label': 'มุมมองใบลา' }, tabs.map(tab => button({ type: 'button', className: 'ta-view-button' + (tab.id === view ? ' active' : ''), 'aria-pressed': tab.id === view, disabled: saving,
        onClick: () => update({ date: undefined, state: undefined, stage: tab.id === 'requests' ? user.role === 'manager' ? 'manager' : user.role === 'hr' ? 'hr' : undefined : undefined }, tab.id) }, icon(tab.symbol, 17), tab.title))),
      filters(), message && p({ className: 'plugin-notice', role: 'status' }, message), error && p({ className: 'ta-error', role: 'alert' }, error), scope && editor(),
      busy && p({ className: 'ta-loading', role: 'status' }, 'กำลังโหลดข้อมูลใบลา…'),
      report && (view === 'dashboard' ? leaveDashboard(report, department => update({ department, employee: undefined }, 'list')) : view === 'calendar' ? leaveCalendar(report, date => update({ date }, 'list'))
        : [leaveTable(report, view === 'requests' ? 'คำขอและผลการอนุมัติ' : 'รายการใบลา', row => { if (!saving) { clear(); selected = row; paint(); document.getElementById('leave-editor')?.scrollIntoView({ block: 'nearest' }) } }), pagination(report)]),
      small({ className: 'ta-method' }, leaveNote)))
  }
  paint(); await refresh()
}
