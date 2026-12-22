import { isAdministrator, roles, type Role, type UserProfile } from './auth.ts'

// A Skill is an admin-authored instruction set. The runtime injects every
// active skill assigned to the account's role into the agent system prompt;
// the Skill System plugin page manages the registry and confirms drafts.
export interface SkillInput {
  name: string
  description: string
  instructions: string
  roles: Role[]
}
export const maxSkillName = 80
export const maxSkillDescription = 200
export const maxSkillInstructions = 2000
export const maxSkillsPerPrompt = 6
export const maxSkillPromptCharacters = 4000

export interface Skill extends SkillInput {
  id: string
  active: boolean
  // System skills ship with the demo and only Super Admin can edit or remove.
  system: boolean
  // Optimistic concurrency: every save rotates this value.
  revision: string
  createdAt: string
  updatedAt: string
}

export type SkillOperation = 'create' | 'update'
// A model can prepare this draft, but only the Skill System form can save it.
export interface SkillDraft {
  operation: SkillOperation
  id?: string
  revision?: string
  skill: SkillInput
}
export const skillOperations: Record<SkillOperation, string> = { create: 'สร้าง Skill', update: 'แก้ไข Skill' }

export const skillTools = [
  { name: 'skill_list', label: 'ดูรายการ Skill ทั้งหมด' },
  { name: 'skill_search', label: 'ค้นหา Skill ตามชื่อ เนื้อหา หรือบทบาท' },
  { name: 'skill_get', label: 'อ่านรายละเอียด Skill รวมคำสั่งเต็ม' },
  { name: 'skill_prepare', label: 'เตรียมร่างสร้างหรือแก้ไข Skill เพื่อให้ผู้ดูแลยืนยันในหน้า Plugin' },
] as const

const shortText = (value: unknown, max: number) => typeof value === 'string' && !!value.trim() && value.trim().length <= max
export const validSkillInput = (body: unknown): body is SkillInput => {
  if (!body || typeof body !== 'object') return false
  const { name, description, instructions, roles: audience } = body as Partial<SkillInput>
  return shortText(name, maxSkillName) && shortText(description, maxSkillDescription) &&
    typeof instructions === 'string' && !!instructions.trim() && instructions.length <= maxSkillInstructions &&
    Array.isArray(audience) && audience.length > 0 &&
    audience.every(role => (roles as readonly string[]).includes(role))
}
// Roles for one skill, accepting either an array or the model's comma string.
export const skillRoles = (value: unknown): Role[] | undefined => {
  const list = typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : []
  const audience = list.map(role => typeof role === 'string' ? role.trim().toLowerCase() : '').filter(Boolean)
  const unique = [...new Set(audience)] as Role[]
  return unique.length && unique.every(role => (roles as readonly string[]).includes(role)) ? unique : undefined
}
export const canManageSkill = (user: UserProfile, skill?: Pick<Skill, 'system'> | null) =>
  isAdministrator(user.role) && (!skill?.system || user.role === 'superadmin')
