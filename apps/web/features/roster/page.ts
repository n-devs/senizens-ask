import { render } from '@elitjs/dom'
import { button, div, form, h1, h2, input, label, option, p, select, small, span, strong, textarea } from '@elitjs/el'
import { CalendarRange, CalendarDays, ChartColumn, ClipboardCheck, ChevronLeft, ChevronRight, Database, LogOut, MessageSquareText, Plus, Puzzle, RefreshCw, X, List } from 'lucide'
import { roleLabels, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { rosterNote, rosterShifts, rosterShiftLabels, rosterStates, rosterStateLabels, type RosterCell, type RosterDraft, type RosterMatrix, type RosterQuery, type RosterQueue, type RosterReport, type RosterRequest, type RosterScope, type RosterShift, type RosterState } from '../../../../packages/contracts/roster.ts'
import { pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { ApiError, decideRosterChange, loadRoster, loadRosterMatrix, loadRosterQueue, loadRosterReport, prepareRosterChange, submitRosterChange } from '../../shared/api.ts'
import { action, brand, icon } from '../../shared/ui.ts'
import { signOut } from '../auth/login.ts'
import { dailyView, dashboardView, matrixView, requestCard, shiftText } from './views.ts'

type View = 'matrix' | 'dashboard' | 'daily' | 'requests'
const views = [{ id: 'matrix', name: 'ตารางเวร', symbol: CalendarDays }, { id: 'dashboard', name: 'Dashboard', symbol: ChartColumn },
  { id: 'daily', name: 'รายการรายวัน', symbol: List }, { id: 'requests', name: 'คำขอ / อนุมัติ', symbol: ClipboardCheck }] as const
type Edit = { employee: string; date: string; shift: RosterShift; reason: string }
const pageSize = 20
const browserMonth = () => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', timeZone: 'Asia/Bangkok' }).formatToParts(new Date()).filter(p => p.type !== 'literal').map(p => p.value).join('-')
const errorMessage = (error: unknown) => error instanceof ApiError && error.status === 403 ? 'ไม่มีสิทธิ์ดำเนินการ หรือ Plugin ถูกปิดใช้งาน'
  : error instanceof ApiError && error.status === 409 ? 'เวรเปลี่ยนแปลง มีคำขอค้างอยู่ หรือมีวันลาอนุมัติแล้ว โปรดตรวจสอบข้อมูลใหม่'
  : error instanceof ApiError && error.status === 400 ? 'กรุณาตรวจสอบข้อมูล วันที่ เวร และเหตุผล' : 'ไม่สามารถดำเนินการได้ กรุณาลองใหม่'

export async function showRoster(user: UserProfile, initialDraft?: RosterDraft) {
  let scope: RosterScope | undefined, report: RosterReport | undefined, matrix: RosterMatrix | undefined, queue: RosterQueue | undefined
  let view: View = 'matrix', query: RosterQuery = { limit: pageSize, offset: 0 }, queueState: RosterState | undefined = 'pending'
  let edit: Edit | undefined, draft = initialDraft, review: RosterRequest | undefined, note = '', message = '', error = '', busy = false, saving = false, sequence = 0
  async function load() {
    const month = query.month
    if (!month || !scope) return
    const seq = ++sequence; busy = true; report = undefined; matrix = undefined; queue = undefined; error = ''; paint()
    try {
      if (view === 'matrix') { const data = await loadRosterMatrix(query); if (seq === sequence) matrix = data }
      else if (view === 'requests') { const data = await loadRosterQueue({ month, state: queueState, limit: pageSize, offset: query.offset }); if (seq === sequence) queue = data }
      else { const data = await loadRosterReport(query); if (seq === sequence) report = data }
    } catch (failure) { if (seq === sequence) error = errorMessage(failure) }
    finally { if (seq === sequence) { busy = false; paint() } }
  }
  async function refresh() {
    busy = true; error = ''; paint()
    try { scope = await loadRoster(); query = { ...query, month: query.month ?? draft?.date.slice(0, 7) ?? scope.month ?? browserMonth(), offset: 0 }; await load() }
    catch (failure) { error = errorMessage(failure); busy = false; paint() }
  }
  function clearForm() { edit = undefined; draft = undefined; review = undefined; note = '' }
  function choose(next: View) {
    if (saving || next === view) return
    view = next; clearForm(); message = ''; query = { ...query, date: undefined, shift: undefined, conflicts: false, offset: 0 }; void load()
  }
  function update(values: Partial<RosterQuery>) { if (saving) return; clearForm(); message = ''; query = { ...query, ...values, offset: 0 }; void load() }
  function openDaily(date: string) { view = 'daily'; update({ date, shift: undefined, conflicts: false }) }
  function openCell(cell?: RosterCell) {
    if (!scope?.canPropose || saving) return
    clearForm(); error = ''; message = ''; edit = { employee: cell?.id ?? query.employee ?? scope.employees.find(p => !query.department || p.department === query.department)?.id ?? '',
      date: cell?.date ?? query.date ?? query.month + '-01', shift: cell?.shift ?? 'D', reason: '' }; paint(); scrollEditor()
  }
  const scrollEditor = () => document.getElementById('roster-editor')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  async function prepare() {
    if (!edit || saving) return
    saving = true; error = ''; paint()
    try { draft = await prepareRosterChange(edit); edit = undefined }
    catch (failure) { error = errorMessage(failure) }
    finally { saving = false; paint(); scrollEditor() }
  }
  async function submit() {
    if (!draft || saving || !scope?.canPropose) return
    saving = true; error = ''; paint()
    try { const saved = await submitRosterChange(draft); clearForm(); message = 'ส่งคำขอรออนุมัติแล้ว · ' + saved.employee + ' ' + saved.date; view = 'requests'; queueState = 'pending'; query = { month: saved.date.slice(0, 7), limit: pageSize, offset: 0 }; await load() }
    catch (failure) { error = errorMessage(failure) }
    finally { saving = false; paint() }
  }
  async function decide(decision: Exclude<RosterState, 'pending'>) {
    if (!review || saving || (decision === 'cancelled' ? !review.canCancel : !review.canDecide)) return
    if (decision === 'rejected' && !note.trim()) { error = 'กรุณาระบุเหตุผลที่ไม่อนุมัติ'; paint(); return }
    saving = true; error = ''; paint()
    try { const saved = await decideRosterChange(review.id, decision, note); clearForm(); message = 'บันทึกผลแล้ว: ' + rosterStateLabels[saved.state]; await load() }
    catch (failure) { error = errorMessage(failure) }
    finally { saving = false; paint() }
  }
  const field = (title: string, values: { value: string; text: string }[], value: string | undefined, set: (value: string) => void) => label({ className: 'ta-field' }, span(title), select({ 'aria-label': title, disabled: saving,
    onChange: (event: Event) => set((event.currentTarget as HTMLSelectElement).value) }, values.map(item => option({ value: item.value, selected: item.value === (value ?? '') }, item.text))))
  const monthInput = () => label({ className: 'ta-field' }, span('เดือน'), input({ type: 'month', 'aria-label': 'เดือนตารางเวร', min: '2000-01', max: '2100-12', value: query.month ?? '', disabled: saving,
    onChange: (event: Event) => { const month = (event.currentTarget as HTMLInputElement).value; if (month) update({ month, date: undefined }) } }))
  function filters() {
    if (!scope) return null
    return div({ className: 'ta-filter-panel' }, div({ className: 'ta-filters roster-filters' }, monthInput(),
      view === 'requests' ? field('สถานะคำขอ', [{ value: '', text: 'ทุกสถานะ' }, ...rosterStates.map(state => ({ value: state, text: rosterStateLabels[state] }))], queueState,
        value => { queueState = value as RosterState || undefined; update({}) }) : [
        field('แผนก', [{ value: '', text: 'ทุกแผนกที่มีสิทธิ์' }, ...scope.departments.map(value => ({ value, text: value }))], query.department, value => update({ department: value || undefined, employee: undefined })),
        field('พนักงาน', [{ value: '', text: 'ทุกคนที่มีสิทธิ์' }, ...scope.employees.filter(person => !query.department || person.department === query.department).map(person => ({ value: person.id, text: person.id }))], query.employee, value => update({ employee: value || undefined })),
        view === 'daily' && label({ className: 'ta-field' }, span('วันที่'), input({ type: 'date', 'aria-label': 'วันที่เวร', disabled: saving, value: query.date ?? '', onChange: (event: Event) => { const date = (event.currentTarget as HTMLInputElement).value; update({ date: date || undefined, ...(date ? { month: date.slice(0, 7) } : {}) }) } })),
        view === 'daily' && field('กะ', [{ value: '', text: 'ทุกกะ' }, ...rosterShifts.map(value => ({ value, text: value + ' · ' + rosterShiftLabels[value] }))], query.shift, value => update({ shift: value as RosterShift || undefined })),
      ]), div({ className: 'ta-filter-actions' },
      view === 'daily' && label({ className: 'ta-toggle' }, input({ type: 'checkbox', checked: query.conflicts ?? false, disabled: saving, onChange: (event: Event) => update({ conflicts: (event.currentTarget as HTMLInputElement).checked }) }), 'เฉพาะเวรที่ตรงวันลา'),
      div({ className: 'roster-actions' }, action('chip', 'รีเฟรชตารางเวร', () => { if (!saving) void refresh() }, icon(RefreshCw, 15), 'รีเฟรช'),
        scope.canPropose && button({ type: 'button', className: 'plugin-primary', disabled: saving, onClick: () => openCell() }, icon(Plus, 16), 'จัดเวร / สร้างคำขอ'))))
  }
  function editor() {
    if (!edit && !draft && !review) return null
    return div({ className: 'roster-editor', id: 'roster-editor' }, div({ className: 'ta-section-heading' }, h2(edit ? 'สร้างคำขอจัดเวร' : draft ? 'ตรวจสอบคำขอจัดเวร' : 'พิจารณาคำขอ'),
      button({ type: 'button', className: 'square', 'aria-label': 'ปิดแบบฟอร์ม', disabled: saving, onClick: () => { clearForm(); error = ''; paint() } }, icon(X, 18))),
    edit && form({ onSubmit: (event: Event) => { event.preventDefault(); void prepare() } },
      div({ className: 'ta-filters roster-filters' }, field('รหัสพนักงาน', scope!.employees.map(person => ({ value: person.id, text: person.id + ' · ' + person.department })), edit.employee, value => { edit!.employee = value }),
        label({ className: 'ta-field' }, span('วันที่จัดเวร'), input({ type: 'date', required: true, value: edit.date, disabled: saving, onChange: (event: Event) => { edit!.date = (event.currentTarget as HTMLInputElement).value } })),
        field('เวรใหม่', rosterShifts.map(value => ({ value, text: value + ' · ' + rosterShiftLabels[value] })), edit.shift, value => { edit!.shift = value as RosterShift })),
      label({ className: 'ta-field roster-reason' }, span('เหตุผลในการจัดเวร'), textarea({ required: true, maxlength: 300, value: edit.reason, disabled: saving, placeholder: 'เหตุผลด้านการจัดตาราง (ไม่ใส่ข้อมูลส่วนบุคคลที่ละเอียดอ่อน)', onInput: (event: Event) => { edit!.reason = (event.currentTarget as HTMLTextAreaElement).value } })),
      button({ type: 'submit', className: 'plugin-primary', disabled: saving }, 'ตรวจสอบคำขอ')),
    draft && div({ className: 'roster-review' }, strong(draft.employee + ' · ' + draft.department + ' · ' + draft.date), p(shiftText(draft.expected) + ' → ' + draft.shift + ' · ' + rosterShiftLabels[draft.shift]), p(draft.reason),
      small('ยังไม่ได้เปลี่ยนเวร ต้องรอ HR / ผู้บริหาร / Super Admin อนุมัติ'), button({ type: 'button', className: 'plugin-primary', disabled: saving || !scope?.canPropose, onClick: () => void submit() }, 'ยืนยันส่งคำขอ')),
    review && div({ className: 'roster-review' }, strong(review.employee + ' · ' + review.department + ' · ' + review.date), p(shiftText(review.expected) + ' → ' + review.shift), p(review.reason),
      label({ className: 'ta-field roster-reason' }, span('หมายเหตุ (จำเป็นเมื่อไม่อนุมัติ)'), textarea({ maxlength: 300, value: note, disabled: saving, onInput: (event: Event) => { note = (event.currentTarget as HTMLTextAreaElement).value } })),
      div({ className: 'roster-actions' }, review.canDecide && button({ type: 'button', className: 'plugin-primary', disabled: saving, onClick: () => void decide('approved') }, 'อนุมัติและเผยแพร่เวร'),
        review.canDecide && button({ type: 'button', className: 'chip', disabled: saving, onClick: () => void decide('rejected') }, 'ไม่อนุมัติ'),
        review.canCancel && button({ type: 'button', className: 'chip', disabled: saving, onClick: () => void decide('cancelled') }, 'ยืนยันยกเลิกคำขอ'))))
  }
  function pagination(data: { total: number; offset: number; limit: number }) {
    return data.total > data.limit && div({ className: 'ta-pagination' }, small((data.offset + 1) + '–' + Math.min(data.offset + data.limit, data.total) + ' จาก ' + data.total),
      button({ type: 'button', className: 'chip', disabled: data.offset === 0 || saving, onClick: () => { query.offset = Math.max(0, data.offset - data.limit); void load() } }, icon(ChevronLeft, 16), 'ก่อนหน้า'),
      button({ type: 'button', className: 'chip', disabled: data.offset + data.limit >= data.total || saving, onClick: () => { query.offset = data.offset + data.limit; void load() } }, 'ถัดไป', icon(ChevronRight, 16)))
  }
  function paint() {
    render('#app', div({ className: 'admin-page ta-page roster-page' }, div({ className: 'admin-header' }, brand(), div({ className: 'admin-actions' }, action('chip', 'กลับ Plugins', () => { location.href = pluginsHref }, icon(Puzzle, 17), 'Plugins'), action('chip', 'ออกจากระบบ', () => void signOut(), icon(LogOut, 17), 'ออกจากระบบ'))),
      div({ className: 'ta-heading' }, div({ className: 'admin-heading' }, span({ className: 'auth-icon roster-icon' }, icon(CalendarRange, 27)), div(h1('Roster Management System'), p('จัดตารางเวรและอนุมัติคำขอ · ' + roleLabels[user.role]))),
        action('plugin-primary', 'ถาม AI Agent เกี่ยวกับตารางเวร', () => { (window.top ?? window).location.href = '/?agentPlugin=roster-management' }, icon(MessageSquareText, 17), 'ถาม AI Agent')),
      div({ className: 'ta-source' }, span(icon(Database, 15), 'PostgreSQL · ตารางเวรแยกจาก OT'), scope && span(scope.employees.length + ' คนในขอบเขตสิทธิ์')),
      div({ className: 'ta-view-switch', role: 'group', 'aria-label': 'มุมมองจัดตารางเวร' }, views.filter(item => item.id !== 'requests' || user.role !== 'employee').map(item => button({ type: 'button', className: 'ta-view-button' + (view === item.id ? ' active' : ''), 'aria-pressed': view === item.id, disabled: saving, onClick: () => choose(item.id) }, icon(item.symbol, 17), item.name))),
      filters(), message && p({ className: 'plugin-notice', role: 'status' }, message), error && p({ className: 'ta-error', role: 'alert' }, error), scope && editor(),
      busy && p({ className: 'ta-loading', role: 'status' }, 'กำลังโหลดตารางเวร…'),
      matrix && matrixView(matrix, !!scope?.canPropose, openCell, openDaily), matrix && pagination(matrix),
      report && (view === 'dashboard' ? dashboardView(report, department => { view = 'matrix'; update({ department, employee: undefined, date: undefined }) }, openDaily) : [dailyView(report, !!scope?.canPropose, openCell), pagination(report)]),
      queue && div({ className: 'roster-queue' }, h2('คำขอจัดเวร'), queue.requests.length ? queue.requests.map(item => requestCard(item, value => { clearForm(); review = value; error = ''; paint(); scrollEditor() })) : p({ className: 'ta-empty' }, 'ไม่มีคำขอตามตัวกรอง'), pagination(queue)),
      small({ className: 'ta-method' }, rosterNote)))
  }
  paint(); await refresh()
}
