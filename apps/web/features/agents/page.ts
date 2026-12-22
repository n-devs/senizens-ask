import { render } from '@elitjs/dom'
import { aside, button, div, h1, h2, input, label, main, p, small, span, textarea } from '@elitjs/el'
import { Bot, Check, CircleAlert, Package, RotateCcw, Search } from 'lucide'
import { roleLabels, type Role, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { maxAgentFocusItems, maxAgentInstructions, maxAgentPersona, type BaseAgent, type BaseAgentDraft, type BaseAgentInput } from '../../../../packages/contracts/agent-base.ts'
import { pluginManifests, type PluginId } from '../../../../packages/contracts/plugins.ts'
import { loadAgentBases, loadKnowledge, loadPlugins, loadSkills, resetAgentBase, updateAgentBase } from '../../shared/api.ts'
import { icon } from '../../shared/ui.ts'
import { pluginSidebar } from '../plugins/shell.ts'

type AccessKind = 'tools' | 'skills' | 'knowledge'

// Agent System page: the per-role Base Agent registry. Every personal agent
// reads its role baseline live, so a saved change updates all of them while
// each agent keeps its own memory. The access sections are restrictions on
// top of plugin permissions (empty list = inherit everything permitted).
export async function showAgents(user: UserProfile, draft?: BaseAgentDraft) {
  const writable = user.role === 'superadmin'
  // Reference lists for the access editors; each degrades gracefully when
  // its plugin is not enabled for this account.
  const [plugins, skills, docs] = await Promise.all([
    loadPlugins().catch(() => undefined), loadSkills().catch(() => undefined), loadKnowledge().catch(() => undefined),
  ])
  let agents: BaseAgent[] = []
  let selected = draft?.role ?? ''
  let query = '', notice = '', busy = false
  const form = { persona: draft?.base.persona ?? '', instructions: draft?.base.instructions ?? '', focus: draft?.base.focus.join('\n') ?? '' }
  const access: Record<AccessKind, Set<string>> = {
    tools: new Set(draft?.base.tools ?? []), skills: new Set(draft?.base.skills ?? []), knowledge: new Set(draft?.base.knowledge ?? []),
  }
  async function refresh() {
    try {
      agents = (await loadAgentBases()).agents
      if (!agents.some(agent => agent.role === selected)) selected = agents[0]?.role ?? ''
    } catch { notice = 'โหลด Base Agent ไม่สำเร็จ กรุณาลองอีกครั้ง' }
    // First load without a draft: show the selected baseline in the form.
    if (!draft && !form.persona && !form.instructions && !form.focus) fillForm(current())
    paint()
  }
  const current = () => agents.find(agent => agent.role === selected)
  const fillForm = (agent?: BaseAgent) => {
    form.persona = agent?.persona ?? ''; form.instructions = agent?.instructions ?? ''; form.focus = agent?.focus.join('\n') ?? ''
    access.tools = new Set(agent?.tools ?? []); access.skills = new Set(agent?.skills ?? []); access.knowledge = new Set(agent?.knowledge ?? [])
  }
  function selectRole(role: string) {
    selected = role; notice = ''
    fillForm(agents.find(agent => agent.role === role))
    paint()
  }
  function collect(): BaseAgentInput {
    return {
      persona: form.persona.trim(), instructions: form.instructions.trim(),
      focus: form.focus.split('\n').map(item => item.trim()).filter(Boolean),
      tools: [...access.tools], skills: [...access.skills], knowledge: [...access.knowledge],
    }
  }
  // Plugin policy decides what the role may reach; the Base Agent list only
  // narrows it. Entries outside the policy simply never match at runtime.
  const permittedPlugins = (role: Role) => new Set(
    (plugins?.policies ?? pluginManifests).filter(item =>
      (item as { allowedRoles?: Role[] }).allowedRoles?.includes(role) ?? manifestRoles(item.id).includes(role)).map(item => item.id))
  const manifestRoles = (id: PluginId) => [...(pluginManifests.find(item => item.id === id)?.roles ?? [])]
  function referenceRows(kind: AccessKind, role: Role) {
    // Tools of plugins the role does not hold are not offered at all — the
    // whitelist only narrows what plugin permissions already allow.
    if (kind === 'tools') return pluginManifests.filter(manifest => permittedPlugins(role).has(manifest.id))
      .flatMap(manifest => manifest.capabilities.filter(item => item.kind === 'tool').map(item => ({
        id: item.name, label: item.name, note: manifest.name, allowed: true,
      })))
    if (kind === 'skills') return (skills?.skills ?? []).map(skill => ({
      id: skill.id, label: skill.name,
      note: skill.roles.includes(role) ? skill.active ? 'มอบหมายแล้ว · เปิดใช้งาน' : 'มอบหมายแล้ว · ปิดใช้งาน' : 'ยังไม่ได้มอบหมายให้ตำแหน่งนี้',
      allowed: skill.roles.includes(role) && skill.active,
    }))
    return (docs?.documents ?? []).map(doc => ({
      id: doc.id, label: doc.title, note: doc.audience.includes(role) ? doc.filename : 'นอก audience ของตำแหน่งนี้', allowed: doc.audience.includes(role),
    }))
  }
  const accessSummary = (kind: AccessKind) => access[kind].size ? access[kind].size + ' รายการ' : 'ไม่จำกัด — ตามสิทธิ์ Plugin'
  function accessEditor(kind: AccessKind, title: string, role: Role) {
    const rows = referenceRows(kind, role)
    const restricted = access[kind].size > 0
    return div({ className: 'skill-roles' },
      div({ className: 'skill-access-head' }, span(title + ' — ' + accessSummary(kind)),
        writable && button({ type: 'button', className: 'chip', disabled: busy, onClick: () => {
          if (restricted) access[kind] = new Set()
          else for (const row of rows) if (row.allowed) access[kind].add(row.id)
          paint()
        } }, restricted ? 'ไม่จำกัดทั้งหมด' : 'จำกัดตามที่ Plugin เปิดให้')),
      rows.length ? div({ className: 'plugin-permission-checks' }, rows.map(row => label({ className: 'plugin-role-check' + (row.allowed ? '' : ' unpermitted') },
        input({ type: 'checkbox', checked: access[kind].has(row.id), disabled: busy || !writable, 'aria-label': row.label,
          onChange: (event: Event) => {
            const box = event.currentTarget as HTMLInputElement
            if (box.checked) access[kind].add(row.id); else access[kind].delete(row.id)
          } }),
        span(row.label), small(row.note))))
        : small('ไม่พบรายการ — Plugin ที่เกี่ยวข้องอาจยังไม่เปิดใช้สำหรับบัญชีนี้'))
  }
  async function save(agent: BaseAgent) {
    if (busy || !writable) return
    const base = collect()
    if (!base.persona || !base.instructions || !base.focus.length || base.focus.length > maxAgentFocusItems) {
      notice = 'กรอกบุคลิก คำสั่งพื้นฐาน และเน้น 1–' + maxAgentFocusItems + ' บรรทัด'; paint(); return
    }
    busy = true; notice = ''; paint()
    try {
      const saved = draft && draft.role === agent.role && draft.operation === 'update'
        ? await updateAgentBase(agent.role, draft.revision ?? agent.revision, base)
        : await updateAgentBase(agent.role, agent.revision, base)
      notice = 'บันทึก Base Agent ' + roleLabels[saved.agent.role] + ' แล้ว — Agent ของทุกบัญชีในตำแหน่งนี้ใช้ค่าใหม่ตั้งแต่คำถามถัดไป'
      await refresh()
    } catch { notice = 'บันทึก Base Agent ไม่สำเร็จ อาจมีการแก้ไขที่ใหม่กว่า กรุณาโหลดใหม่'; busy = false; paint() }
  }
  async function restore(agent: BaseAgent) {
    if (busy || !writable) return
    if (!window.confirm('คืนค่า Base Agent ' + roleLabels[agent.role] + ' เป็นค่าเริ่มต้นของระบบ?')) return
    busy = true; notice = ''; paint()
    try {
      await resetAgentBase(agent.role, agent.revision)
      notice = 'คืนค่า Base Agent ' + roleLabels[agent.role] + ' แล้ว'
      await refresh()
    } catch { notice = 'คืนค่าไม่สำเร็จ'; busy = false; paint() }
  }
  function editor(agent: BaseAgent) {
    const isDraft = !!draft && draft.role === agent.role
    return aside({ className: 'plugin-detail' },
      isDraft && p({ className: 'plugin-warning' }, icon(CircleAlert, 16),
        'ร่างจาก Agent — ตรวจสอบเนื้อหาแล้วกดบันทึกเพื่อยืนยัน หรือกดยกเลิก'),
      !writable && p({ className: 'plugin-warning' }, icon(CircleAlert, 16), 'อ่านอย่างเดียว — แก้ไขได้เฉพาะ Super Admin'),
      label({ className: 'ta-field' }, span('บุคลิก (สูงสุด ' + maxAgentPersona + ' ตัวอักษร)'), input({ maxlength: maxAgentPersona, value: form.persona, disabled: busy || !writable,
        onInput: (event: Event) => { form.persona = (event.currentTarget as HTMLInputElement).value } })),
      label({ className: 'ta-field skill-instructions' }, span('คำสั่งพื้นฐานของ Agent ทุกตัวในตำแหน่งนี้ (สูงสุด ' + maxAgentInstructions + ' ตัวอักษร)'),
        textarea({ maxlength: maxAgentInstructions, rows: 7, value: form.instructions, disabled: busy || !writable, placeholder: 'แนวทางหลักที่ Agent ต้องยึดถือ…',
          onInput: (event: Event) => { form.instructions = (event.currentTarget as HTMLTextAreaElement).value } })),
      label({ className: 'ta-field' }, span('เรื่องที่เน้น — บรรทัดละ 1 รายการ สูงสุด ' + maxAgentFocusItems + ' บรรทัด'),
        textarea({ rows: 3, value: form.focus, disabled: busy || !writable,
          onInput: (event: Event) => { form.focus = (event.currentTarget as HTMLTextAreaElement).value } })),
      accessEditor('tools', 'เครื่องมือ (Tools) — จำกัดจากสิทธิ์ Plugin ของตำแหน่งนี้', agent.role),
      accessEditor('skills', 'Skill — เลือกจาก Skill ที่มอบหมายให้ตำแหน่งนี้', agent.role),
      accessEditor('knowledge', 'คลังความรู้ — เอกสารที่ Agent ค้นพบได้ (ยังจำกัดด้วย audience เดิม)', agent.role),
      small('อัปเดตล่าสุด ' + new Date(agent.updatedAt).toLocaleString('th-TH')),
      div({ className: 'plugin-detail-actions' },
        writable && button({ type: 'button', className: 'plugin-primary', disabled: busy, onClick: () => void save(agent) }, 'บันทึก' + (isDraft ? 'เพื่อยืนยันร่าง' : '')),
        writable && button({ type: 'button', className: 'chip', disabled: busy, onClick: () => void restore(agent) }, icon(RotateCcw, 15), ' คืนค่าเริ่มต้น'),
        isDraft && button({ type: 'button', className: 'chip', disabled: busy, onClick: () => { draft = undefined; notice = 'ยกเลิกร่างแล้ว'; paint() } }, 'ยกเลิก')))
  }
  function details() {
    const agent = current()
    if (!agent) return null
    return aside({ className: 'plugin-detail' },
      div({ className: 'plugin-detail-heading' }, span({ className: 'plugin-icon agent-system large' }, icon(Bot, 30)),
        div(h2(roleLabels[agent.role]), small('The Senizens · Base Agent'))),
      p({ className: 'plugin-detail-description' }, agent.persona),
      editor(agent))
  }
  function listing() {
    const needle = query.trim().toLowerCase()
    const items = agents.filter(agent => !needle ||
      [roleLabels[agent.role], agent.persona, agent.instructions, ...agent.focus].some(value => value.toLowerCase().includes(needle)))
    return div({ className: 'plugin-grid' }, items.length ? items.map(agent =>
      button({ type: 'button', className: 'plugin-card' + (selected === agent.role ? ' selected' : ''),
        onClick: () => selectRole(agent.role) },
        div({ className: 'plugin-card-top' }, span({ className: 'plugin-icon agent-system' }, icon(Bot, 24)),
          span({ className: 'plugin-status enabled' }, icon(Check, 13), roleLabels[agent.role])),
        p(agent.persona),
        div({ className: 'plugin-card-meta' }, small('Tools ' + (agent.tools?.length ?? 0) + ' · Skills ' + (agent.skills?.length ?? 0) + ' · ความรู้ ' + (agent.knowledge?.length ?? 0)))))
      : div({ className: 'plugin-empty' }, icon(Package, 27), p('ไม่พบ Base Agent ที่ตรงกับตัวกรอง')))
  }
  function paint() {
    render('#app', div({ className: 'plugin-shell' },
      pluginSidebar(user),
      main({ className: 'plugin-main' },
        div({ className: 'plugin-page-header' },
          div(h1('Agent System'), p('Base Agent รายตำแหน่ง — แก้ไขครั้งเดียว Agent ของทุกบัญชีในตำแหน่งนั้นอัปเดตทันที โดยความจำเดิมของแต่ละ Agent ยังอยู่')),
          div({ className: 'plugin-search' }, icon(Search, 20), input({ type: 'search', 'aria-label': 'ค้นหา Base Agent', placeholder: 'ค้นหา Base Agent', value: query,
            onInput: (event: Event) => { query = (event.target as HTMLInputElement).value; paint() } }))),
        notice && p({ className: 'plugin-notice', role: 'status' }, notice),
        div({ className: 'plugin-content' },
          div({ className: 'plugin-directory' }, div({ className: 'plugin-list-heading' },
            h2('Base Agent ทั้งหมด'), small('ลำดับคำสั่ง: Base Agent → Skill → ความจำของแต่ละ Agent')),
            div({ id: 'agent-list' }, listing())),
          agents.length && details()))))
  }
  await refresh()
}
