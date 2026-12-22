import { render } from '@elitjs/dom'
import { aside, button, div, h1, h2, h3, input, label, main, p, small, span, textarea } from '@elitjs/el'
import { Check, CircleAlert, CirclePlus, Package, Pencil, Power, ScrollText, Search, Trash2 } from 'lucide'
import { type UserProfile } from '../../../../packages/contracts/auth.ts'
import { maxInstructionBody, maxInstructionTitle, safetyCore, type Instruction, type InstructionDraft } from '../../../../packages/contracts/instructions.ts'
import { changeInstructionState, createInstruction, deleteInstruction, loadInstructions, updateInstruction } from '../../shared/api.ts'
import { action, icon } from '../../shared/ui.ts'
import { pluginSidebar } from '../plugins/shell.ts'

// Instructions System page: the global rulebook every agent follows. The
// safety core is listed read-only — it lives outside the registry and can
// never be edited or disabled from here.
export async function showInstructions(user: UserProfile, draft?: InstructionDraft) {
  const writable = user.role === 'superadmin'
  let instructions: Instruction[] = []
  let selected = draft?.id ?? ''
  let mode: 'view' | 'create' | 'edit' = draft ? (draft.operation === 'update' ? 'edit' : 'create') : 'view'
  let query = '', notice = '', busy = false
  let editId = draft?.id ?? ''
  const form = { title: draft?.instruction.title ?? '', body: draft?.instruction.body ?? '' }
  async function refresh() {
    try {
      instructions = (await loadInstructions()).instructions
      if (!instructions.some(item => item.id === selected)) selected = instructions[0]?.id ?? ''
    } catch { notice = 'โหลดกฎกลางไม่สำเร็จ กรุณาลองอีกครั้ง' }
    paint()
  }
  const current = () => instructions.find(item => item.id === selected)
  const fillForm = (item?: Instruction) => {
    form.title = item?.title ?? ''; form.body = item?.body ?? ''
  }
  function selectItem(id: string) {
    selected = id; notice = ''
    fillForm(instructions.find(item => item.id === id))
    paint()
  }
  function startCreate() {
    mode = 'create'; selected = ''; editId = ''
    form.title = ''; form.body = ''
    paint()
  }
  function startEdit(item: Instruction) {
    mode = 'edit'; selected = item.id; editId = item.id
    fillForm(item)
    paint()
  }
  async function save() {
    if (busy || !writable) return
    const rule = { title: form.title.trim(), body: form.body.trim() }
    if (!rule.title || !rule.body) { notice = 'กรอกชื่อกฎและเนื้อหากฎ'; paint(); return }
    busy = true; notice = ''; paint()
    try {
      const existing = mode === 'edit' ? instructions.find(item => item.id === editId) : undefined
      if (mode === 'edit' && !existing) { notice = 'ไม่พบกฎเดิมของร่าง อาจถูกลบไปแล้ว'; busy = false; paint(); return }
      const saved = mode === 'edit' && existing
        ? await updateInstruction(existing.id, existing.revision, rule)
        : await createInstruction(rule)
      selected = saved.instruction.id
      notice = (mode === 'edit' ? 'บันทึกการแก้ไขกฎกลางแล้ว' : 'เพิ่มกฎกลางแล้ว') + ' — Agent ทุกตัวใช้กฎนี้ตั้งแต่คำถามถัดไป'
      mode = 'view'
      await refresh()
    } catch { notice = 'บันทึกกฎกลางไม่สำเร็จ อาจมีการแก้ไขที่ใหม่กว่า กรุณาโหลดใหม่'; busy = false; paint() }
  }
  async function toggle(item: Instruction) {
    if (busy || !writable) return
    busy = true; notice = ''; paint()
    try {
      await changeInstructionState(item.id, item.revision, !item.active)
      notice = (item.active ? 'ปิดใช้งาน' : 'เปิดใช้งาน') + 'กฎ ' + item.title + ' แล้ว'
      await refresh()
    } catch { notice = 'เปลี่ยนสถานะไม่สำเร็จ'; busy = false; paint() }
  }
  async function remove(item: Instruction) {
    if (busy || !writable) return
    if (!window.confirm('ลบกฎ "' + item.title + '" ถาวร? Agent ทุกตัวจะไม่ได้รับกฎนี้อีก')) return
    busy = true; notice = ''; paint()
    try {
      await deleteInstruction(item.id, item.revision)
      notice = 'ลบกฎ ' + item.title + ' แล้ว'
      selected = ''
      await refresh()
    } catch { notice = 'ลบกฎไม่สำเร็จ'; busy = false; paint() }
  }
  function editor(item: Instruction | null) {
    const isDraft = !!draft && mode !== 'view'
    return aside({ className: 'plugin-detail' },
      isDraft && p({ className: 'plugin-warning' }, icon(CircleAlert, 16),
        'ร่างจาก Agent — ตรวจสอบเนื้อหาแล้วกดบันทึกเพื่อยืนยัน หรือกดยกเลิก'),
      mode === 'edit' && item?.system && p({ className: 'plugin-warning' }, icon(CircleAlert, 16), 'กฎตั้งต้นของระบบ — แก้ไขได้แต่โปรดพิจารณาผลต่อ Agent ทุกตัว'),
      label({ className: 'ta-field' }, span('ชื่อกฎ (สูงสุด ' + maxInstructionTitle + ' ตัวอักษร)'), input({ maxlength: maxInstructionTitle, value: form.title, disabled: busy || !writable,
        onInput: (event: Event) => { form.title = (event.currentTarget as HTMLInputElement).value } })),
      label({ className: 'ta-field skill-instructions' }, span('เนื้อหากฎ — Agent ทุกตัวทุกบทบาทยึดถือ (สูงสุด ' + maxInstructionBody + ' ตัวอักษร)'),
        textarea({ maxlength: maxInstructionBody, rows: 8, value: form.body, disabled: busy || !writable, placeholder: 'เช่น กฎการใช้ tool หรือแนวทางการตอบที่ใช้ร่วมกันทั้งระบบ…',
          onInput: (event: Event) => { form.body = (event.currentTarget as HTMLTextAreaElement).value } })),
      div({ className: 'plugin-detail-actions' },
        writable && button({ type: 'button', className: 'plugin-primary', disabled: busy, onClick: () => void save() }, 'บันทึก' + (isDraft ? 'เพื่อยืนยันร่าง' : mode === 'edit' ? 'การแก้ไข' : 'กฎใหม่')),
        isDraft && button({ type: 'button', className: 'chip', disabled: busy, onClick: () => { draft = undefined; mode = 'view'; notice = 'ยกเลิกร่างแล้ว'; paint() } }, 'ยกเลิก')))
  }
  function viewer(item: Instruction) {
    return div({ className: 'skill-viewer' },
      item.system && span({ className: 'skill-badge' }, 'กฎตั้งต้นของระบบ'),
      p({ className: 'skill-text' }, item.body),
      small('อัปเดต ' + new Date(item.updatedAt).toLocaleString('th-TH')),
      writable && div({ className: 'plugin-detail-actions' },
        button({ type: 'button', className: 'chip', disabled: busy, onClick: () => startEdit(item) }, icon(Pencil, 15), ' แก้ไข'),
        button({ type: 'button', className: 'chip', disabled: busy, onClick: () => void toggle(item) }, icon(Power, 15), item.active ? ' ปิดใช้งาน' : ' เปิดใช้งาน'),
        button({ type: 'button', className: 'chip plugin-remove', disabled: busy, onClick: () => void remove(item) }, icon(Trash2, 15), ' ลบ')))
  }
  function details() {
    const item = current()
    if (mode === 'view') {
      if (!item) return null
      return aside({ className: 'plugin-detail' },
        div({ className: 'plugin-detail-heading' }, span({ className: 'plugin-icon instructions-system large' }, icon(ScrollText, 30)),
          div(h2(item.title), small('The Senizens · กฎกลาง' + (item.active ? ' · เปิดใช้งาน' : ' · ปิดใช้งาน')))),
        p({ className: 'plugin-detail-description' }, 'มีผลกับ Agent ทุกตัวทุกบทบาท'),
        viewer(item))
    }
    return aside({ className: 'plugin-detail' }, editor(mode === 'edit' ? item ?? null : null))
  }
  const card = (item: Instruction) =>
    button({ type: 'button', className: 'plugin-card' + (selected === item.id && mode === 'view' ? ' selected' : ''),
      onClick: () => { selectItem(item.id); mode = 'view'; paint() } },
      div({ className: 'plugin-card-top' }, span({ className: 'plugin-icon instructions-system' }, icon(ScrollText, 24)),
        span({ className: 'plugin-status' + (item.active ? ' enabled' : '') }, item.active && icon(Check, 13), item.active ? 'เปิดใช้งาน' : 'ปิดใช้งาน')),
      h3(item.title), p(item.body),
      div({ className: 'plugin-card-meta' }, small(item.system ? 'กฎตั้งต้นของระบบ' : 'กฎที่เพิ่มภายหลัง')))
  function listing() {
    const needle = query.trim().toLowerCase()
    const items = instructions.filter(item => !needle || [item.title, item.body].some(value => value.toLowerCase().includes(needle)))
    return div({ className: 'plugin-grid' }, items.length ? items.map(card)
      : div({ className: 'plugin-empty' }, icon(Package, 27), p('ไม่พบกฎกลางที่ตรงกับตัวกรอง')))
  }
  function safetyPanel() {
    return div({ className: 'plugin-section skill-viewer' }, h3(icon(ScrollText, 18), ' กฎความปลอดภัยแกน — แก้ไขไม่ได้'),
      small('อยู่นอก registry และมีผลกับ Agent ทุกตัวเสมอ แม้ปิดกฎอื่นทั้งหมด'),
      p({ className: 'skill-text' }, safetyCore.join('\n')))
  }
  function paint() {
    render('#app', div({ className: 'plugin-shell' },
      pluginSidebar(user),
      main({ className: 'plugin-main' },
        div({ className: 'plugin-page-header' },
          div(h1('Instructions System'), p('กฎกลางระดับระบบ — แก้ไขครั้งเดียว Agent ทุกตัวทุกบทบาทใช้กฎใหม่ทันที ลำดับคำสั่ง: กฎกลาง → Base Agent → Skill → ความจำ')),
          div({ className: 'plugin-search' }, icon(Search, 20), input({ type: 'search', 'aria-label': 'ค้นหากฎกลาง', placeholder: 'ค้นหากฎกลาง', value: query,
            onInput: (event: Event) => { query = (event.target as HTMLInputElement).value; paint() } })),
          writable && action('plugin-primary', 'เพิ่มกฎ', () => startCreate(), icon(CirclePlus, 16))),
        notice && p({ className: 'plugin-notice', role: 'status' }, notice),
        div({ className: 'plugin-content' },
          div({ className: 'plugin-directory' }, div({ className: 'plugin-list-heading' },
            h2('กฎกลางของระบบ'), small(instructions.filter(item => item.active).length + ' กฎที่เปิดใช้งาน')),
            div({ id: 'instruction-list' }, listing())),
          (instructions.length || mode !== 'view') && details()),
        safetyPanel())))
  }
  await refresh()
}
