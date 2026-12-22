import { render } from '@elitjs/dom'
import { aside, button, div, h1, h2, h3, input, label, main, p, small, span, textarea } from '@elitjs/el'
import { Check, CircleAlert, CirclePlus, Package, Pencil, Power, Search, Sparkles, Trash2 } from 'lucide'
import { isAdministrator, roleLabels, roles, type Role, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { maxSkillInstructions, type Skill, type SkillDraft } from '../../../../packages/contracts/skills.ts'
import { changeSkillState, createSkill, deleteSkill, loadSkills, updateSkill } from '../../shared/api.ts'
import { action, icon } from '../../shared/ui.ts'
import { pluginSidebar } from '../plugins/shell.ts'


type Mode = 'view' | 'create' | 'edit'

// Skill System page: registry of agent instruction sets. Administrators edit
// here; agent drafts arrive prefilled and still require an explicit save.
export async function showSkills(user: UserProfile, draft?: SkillDraft) {
  let skills: Skill[] = []
  let selected = draft?.id ?? ''
  // editId pins the skill an edit form saves to, even if the list reorders.
  let editId = draft?.id ?? ''
  let mode: Mode = draft ? (draft.operation === 'update' ? 'edit' : 'create') : 'view'
  let query = '', notice = '', busy = false
  const form = {
    name: draft?.skill.name ?? '', description: draft?.skill.description ?? '',
    instructions: draft?.skill.instructions ?? '', audience: new Set<Role>(draft?.skill.roles ?? []),
  }
  async function refresh() {
    try {
      skills = (await loadSkills()).skills
      if (!skills.some(skill => skill.id === selected)) selected = skills[0]?.id ?? ''
    } catch { notice = 'โหลด Skill ไม่สำเร็จ กรุณาลองอีกครั้ง' }
    paint()
  }
  const current = () => skills.find(skill => skill.id === selected)
  // Admin sees system skills read-only; Super Admin manages everything.
  const editable = (skill?: Skill | null) => isAdministrator(user.role) && (!skill?.system || user.role === 'superadmin')
  function collect(): SkillDraft['skill'] {
    return { name: form.name.trim(), description: form.description.trim(), instructions: form.instructions.trim(), roles: roles.filter(role => form.audience.has(role)) }
  }
  function startCreate() {
    mode = 'create'; selected = ''; editId = ''
    form.name = ''; form.description = ''; form.instructions = ''; form.audience = new Set()
    paint()
  }
  function startEdit(skill: Skill) {
    mode = 'edit'; selected = skill.id; editId = skill.id
    form.name = skill.name; form.description = skill.description; form.instructions = skill.instructions
    form.audience = new Set(skill.roles)
    paint()
  }
  async function save() {
    if (busy) return
    const skill = collect()
    if (!skill.name || !skill.description || !skill.instructions || !skill.roles.length) {
      notice = 'กรอกชื่อ คำอธิบาย คำสั่ง และเลือกบทบาทอย่างน้อยหนึ่งบทบาท'; paint(); return
    }
    busy = true; notice = ''; paint()
    try {
      const existing = mode === 'edit' ? skills.find(item => item.id === editId) : undefined
      if (mode === 'edit' && !existing) { notice = 'ไม่พบ Skill เดิมของร่าง อาจถูกลบไปแล้ว'; busy = false; paint(); return }
      const saved = mode === 'edit' && existing
        ? await updateSkill(existing.id, existing.revision, skill)
        : await createSkill(skill)
      selected = saved.skill.id
      notice = (mode === 'edit' ? 'บันทึกการแก้ไข Skill แล้ว' : 'สร้าง Skill แล้ว') + ' — Agent จะได้รับคำสั่งนี้ทันทีตามบทบาท'
      mode = 'view'
      await refresh()
    } catch { notice = 'บันทึก Skill ไม่สำเร็จ กรุณาตรวจข้อมูลและสิทธิ์แล้วลองใหม่'; busy = false; paint() }
  }
  async function toggle(skill: Skill) {
    if (busy || !editable(skill)) return
    busy = true; notice = ''; paint()
    try {
      await changeSkillState(skill.id, skill.revision, !skill.active)
      notice = (skill.active ? 'ปิดใช้งาน' : 'เปิดใช้งาน') + ' Skill ' + skill.name + ' แล้ว'
      await refresh()
    } catch { notice = 'เปลี่ยนสถานะไม่สำเร็จ'; busy = false; paint() }
  }
  async function remove(skill: Skill) {
    if (busy || !editable(skill)) return
    if (!window.confirm('ลบ Skill "' + skill.name + '" ถาวร? Agent จะไม่ได้รับคำสั่งนี้อีก')) return
    busy = true; notice = ''; paint()
    try {
      await deleteSkill(skill.id, skill.revision)
      notice = 'ลบ Skill ' + skill.name + ' แล้ว'
      selected = ''
      await refresh()
    } catch { notice = 'ลบ Skill ไม่สำเร็จ'; busy = false; paint() }
  }
  const roleOption = (role: Role) => label({ className: 'plugin-role-check' },
    input({ type: 'checkbox', checked: form.audience.has(role), disabled: busy, 'aria-label': roleLabels[role],
      onChange: (event: Event) => {
        const box = event.currentTarget as HTMLInputElement
        if (box.checked) form.audience.add(role); else form.audience.delete(role)
      } }),
    span(roleLabels[role]))
  function editor(skill: Skill | null) {
    const isDraft = !!draft && mode !== 'view'
    return aside({ className: 'plugin-detail' },
      isDraft && p({ className: 'plugin-warning' }, icon(CircleAlert, 16),
        'ร่างจาก Agent — ตรวจสอบเนื้อหาแล้วกดบันทึกเพื่อยืนยัน หรือกดยกเลิก'),
      mode === 'edit' && skill?.system && p({ className: 'plugin-warning' }, icon(CircleAlert, 16), 'Skill ระดับระบบ — Super Admin เท่านั้นที่บันทึกได้'),
      label({ className: 'ta-field' }, span('ชื่อ Skill'), input({ maxlength: 80, value: form.name, placeholder: 'เช่น สรุปรายงานประจำวัน', disabled: busy,
        onInput: (event: Event) => { form.name = (event.currentTarget as HTMLInputElement).value } })),
      label({ className: 'ta-field' }, span('คำอธิบาย'), input({ maxlength: 200, value: form.description, placeholder: 'Skill นี้ใช้ทำอะไร', disabled: busy,
        onInput: (event: Event) => { form.description = (event.currentTarget as HTMLInputElement).value } })),
      label({ className: 'ta-field skill-instructions' }, span('คำสั่งสำหรับ Agent (สูงสุด ' + maxSkillInstructions + ' ตัวอักษร)'),
        textarea({ maxlength: maxSkillInstructions, rows: 8, value: form.instructions, placeholder: 'ขั้นตอนหรือแนวทางที่ Agent ต้องทำตาม…', disabled: busy,
          onInput: (event: Event) => { form.instructions = (event.currentTarget as HTMLTextAreaElement).value } })),
      div({ className: 'skill-roles' }, span('บทบาทที่ได้รับ Skill นี้'), div({ className: 'plugin-permission-checks' }, roles.map(roleOption))),
      div({ className: 'plugin-detail-actions' },
        button({ type: 'button', className: 'plugin-primary', disabled: busy, onClick: () => void save() }, 'บันทึก' + (isDraft ? 'เพื่อยืนยันร่าง' : mode === 'edit' ? 'การแก้ไข' : 'Skill ใหม่')),
        button({ type: 'button', className: 'chip', disabled: busy, onClick: () => { draft = undefined; mode = 'view'; notice = 'ยกเลิกร่างแล้ว'; paint() } }, 'ยกเลิก')))
  }
  function viewer(skill: Skill) {
    const writable = editable(skill)
    return div({ className: 'skill-viewer' },
      skill.system && span({ className: 'skill-badge' }, 'ระดับระบบ'),
      div({ className: 'skill-roles' }, span('ได้รับโดย'), div({ className: 'plugin-role-list' }, skill.roles.map(role => span(roleLabels[role])))),
      p({ className: 'skill-text' }, skill.instructions),
      small('อัปเดต ' + new Date(skill.updatedAt).toLocaleString('th-TH')),
      writable && div({ className: 'plugin-detail-actions' },
        button({ type: 'button', className: 'chip', disabled: busy, onClick: () => startEdit(skill) }, icon(Pencil, 15), ' แก้ไข'),
        button({ type: 'button', className: 'chip', disabled: busy, onClick: () => void toggle(skill) }, icon(Power, 15), skill.active ? ' ปิดใช้งาน' : ' เปิดใช้งาน'),
        button({ type: 'button', className: 'chip plugin-remove', disabled: busy, onClick: () => void remove(skill) }, icon(Trash2, 15), ' ลบ')))
  }
  function details() {
    const skill = current()
    if (mode !== 'view' || !skill) return editor(mode === 'edit' ? skill ?? null : null)
    return aside({ className: 'plugin-detail' },
      div({ className: 'plugin-detail-heading' }, span({ className: 'plugin-icon skill-system large' }, icon(Sparkles, 30)),
        div(h2(skill.name), small('The Senizens · Skill'))),
      p({ className: 'plugin-detail-description' }, skill.description),
      viewer(skill))
  }
  function listing() {
    const needle = query.trim().toLowerCase()
    const items = skills.filter(skill => !needle ||
      [skill.name, skill.description, skill.instructions, ...skill.roles.map(role => roleLabels[role])].some(value => value.toLowerCase().includes(needle)))
    return div({ className: 'plugin-grid' }, items.length ? items.map(skill =>
      button({ type: 'button', className: 'plugin-card' + (selected === skill.id && mode === 'view' ? ' selected' : ''),
        onClick: () => { selected = skill.id; mode = 'view'; notice = ''; paint() } },
        div({ className: 'plugin-card-top' }, span({ className: 'plugin-icon skill-system' }, icon(Sparkles, 24)),
          span({ className: 'plugin-status' + (skill.active ? ' enabled' : '') }, skill.active && icon(Check, 13), skill.active ? 'เปิดใช้งาน' : 'ปิดใช้งาน')),
        h3(skill.name), p(skill.description),
        div({ className: 'plugin-card-meta' }, small(skill.roles.map(role => roleLabels[role]).join(' · ')))))
      : div({ className: 'plugin-empty' }, icon(Package, 27), p('ยังไม่มี Skill ที่ตรงกับตัวกรอง')))
  }
  function paint() {
    render('#app', div({ className: 'plugin-shell' },
      pluginSidebar(user),
      main({ className: 'plugin-main' },
        div({ className: 'plugin-page-header' },
          div(h1('Skill System'), p('ชุดคำสั่งของ Agent — ระบบผนวกคำสั่งที่เปิดใช้งานเข้าบุคลิกของ Agent ตามบทบาท')),
          div({ className: 'plugin-search' }, icon(Search, 20), input({ type: 'search', 'aria-label': 'ค้นหา Skill', placeholder: 'ค้นหา Skill', value: query,
            onInput: (event: Event) => { query = (event.target as HTMLInputElement).value; paint() } })),
          isAdministrator(user.role) && action('plugin-primary', 'สร้าง Skill', () => startCreate(), icon(CirclePlus, 16))),
        notice && p({ className: 'plugin-notice', role: 'status' }, notice),
        div({ className: 'plugin-content' },
          div({ className: 'plugin-directory' }, div({ className: 'plugin-list-heading' },
            h2('Skill ขององค์กร'), small(skills.length + ' รายการ · Agent รับเฉพาะ Skill ที่เปิดใช้งานของบทบาทตน')),
            div({ id: 'skill-list' }, listing())),
          (mode !== 'view' || current()) && details()))))
  }
  await refresh()
}
