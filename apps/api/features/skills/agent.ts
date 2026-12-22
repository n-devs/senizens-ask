import { roleLabels } from '../../../../packages/contracts/auth.ts'
import { skillRoles, validSkillInput, type Skill, type SkillDraft } from '../../../../packages/contracts/skills.ts'
import type { ExecutiveCard } from '../../../../packages/contracts/ask.ts'
import { resultCard, type ToolArgs } from '../plugins/tool-safety.ts'
import type { SkillService } from './service.ts'

export interface SkillToolResult {
  result: Record<string, unknown>
  cards: ExecutiveCard[]
  draft?: SkillDraft
}

const publicSkill = ({ id, name, description, roles, active, system }: Skill) =>
  ({ id, name, description, roles, active, system })

// Read-only registry access for the model; writes are drafts only. Skills are
// admin-authored instructions, so returning the full text is intended use.
export async function skillTool(name: string, args: ToolArgs, service: SkillService): Promise<SkillToolResult> {
  const skills = await service.catalog()
  if (name === 'skill_list') {
    const from = Number(args.offset ?? 0)
    const page = skills.slice(from, from + Number(args.limit ?? 10)).map(publicSkill)
    return { result: { total: skills.length, skills: page }, cards: [resultCard('รายการ Skill', page)] }
  }
  if (name === 'skill_search') {
    const words = String(args.query).toLowerCase().split(/\s+/).filter(Boolean)
    const hits = skills.filter(skill => {
      const text = [skill.name, skill.description, skill.instructions, ...skill.roles.map(role => roleLabels[role])].join(' ').toLowerCase()
      return words.every(word => text.includes(word))
    }).slice(0, 12).map(publicSkill)
    return { result: { total: hits.length, skills: hits }, cards: [resultCard('ค้นหา Skill', hits)] }
  }
  if (name === 'skill_get') {
    const skill = skills.find(item => item.id === args.id)
    return skill
      ? { result: { ...publicSkill(skill), instructions: skill.instructions }, cards: [resultCard(skill.name, [{ คำอธิบาย: skill.description }, { บทบาท: skill.roles.map(role => roleLabels[role]).join(', ') }, { สถานะ: skill.active ? 'เปิดใช้งาน' : 'ปิดใช้งาน' }])] }
      : { result: { error: 'Skill not found' }, cards: [] }
  }
  // skill_prepare: build one unsaved draft; the Skill System form is the only writer.
  const operation = args.operation === 'update' ? 'update' : 'create'
  if (operation === 'update' && typeof args.id !== 'string')
    return { result: { error: 'Update requires the exact skill id' }, cards: [] }
  const existing = operation === 'update' ? skills.find(item => item.id === args.id) : undefined
  if (operation === 'update' && !existing)
    return { result: { error: 'Skill not found' }, cards: [] }
  const audience = skillRoles(args.audience)
  const input = { name: String(args.name ?? '').trim(), description: String(args.description ?? '').trim(), instructions: String(args.instructions ?? '').trim(), roles: audience ?? [] }
  if (!audience || !validSkillInput(input))
    return { result: { error: 'Invalid skill draft: name, description, instructions (≤2000) and at least one valid role are required' }, cards: [] }
  const draft: SkillDraft = {
    operation,
    ...(existing ? { id: existing.id, revision: existing.revision } : {}),
    skill: input,
  }
  return {
    result: { prepared: true, saved: false, operation, skill: input, audience: input.roles.map(role => roleLabels[role]), requiresConfirmation: 'ผู้ดูแลต้องยืนยันในหน้า Skill System ก่อนบันทึกจริง' },
    cards: [resultCard(operation === 'create' ? 'ร่างสร้าง Skill' : 'ร่างแก้ไข Skill', [{ ชื่อ: input.name }, { คำอธิบาย: input.description }, { บทบาท: input.roles.map(role => roleLabels[role]).join(', ') }])],
    draft,
  }
}
