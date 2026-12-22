import { roles, roleLabels, type Role } from './auth.ts'

// A Base Agent is the per-role instruction baseline (persona, base
// instructions and focus areas) plus an access profile: which tools, skills
// and knowledge documents its agents may use. Every personal agent inherits
// it live from the registry, so a Super Admin update reaches all agents of
// that role on the next question, while each agent keeps its own memory.
// Access lists are additional restrictions only — an empty list inherits
// everything the role's plugin permissions already allow, and they can never
// grant anything beyond those permissions.
export interface BaseAgentAccess {
  tools: string[]
  skills: string[]
  knowledge: string[]
}
export interface BaseAgentInput extends BaseAgentAccess {
  persona: string
  instructions: string
  focus: string[]
}
export interface BaseAgent extends BaseAgentInput {
  role: Role
  system: boolean
  // Optimistic concurrency: every save rotates this value.
  revision: string
  updatedAt: string
}
export const maxAgentPersona = 300
export const maxAgentInstructions = 3000
export const maxAgentFocusItems = 5
export const maxAgentFocusLength = 120
export const maxAccessEntries = 100
export const maxAccessIdLength = 80
export const emptyAccess = (): BaseAgentAccess => ({ tools: [], skills: [], knowledge: [] })

// Factory access per position: which function tools the role's agents start
// with. These are restrictions on top of plugin permissions — a role whose
// plugins never grant a tool stays without it, and Super Admin keeps
// everything. Skills and knowledge start unrestricted ([]); the audience and
// role assignment already scope them.
const timeTools = ['time_attendance_scope', 'time_attendance_summary', 'time_attendance_daily', 'time_attendance_exceptions', 'time_attendance_employee']
const rosterReadTools = ['roster_scope', 'roster_summary', 'roster_daily', 'roster_employee', 'roster_conflicts', 'roster_requests']
const leaveReadTools = ['leave_scope', 'leave_summary', 'leave_calendar', 'leave_list', 'leave_employee', 'leave_requests']
const knowledgeTools = ['knowledge_list_documents', 'knowledge_search']
const opsTools = [...timeTools, ...rosterReadTools, ...leaveReadTools, ...knowledgeTools]
export const defaultAgentAccess: Record<Role, BaseAgentAccess> = {
  superadmin: emptyAccess(),
  admin: {
    tools: ['account_summary', 'account_search', 'account_get', 'account_departments', 'account_prepare',
      'skill_list', 'skill_search', 'skill_get', 'skill_prepare', 'system_config_read', ...knowledgeTools],
    skills: [], knowledge: [],
  },
  executive: { tools: opsTools, skills: [], knowledge: [] },
  hr: { tools: opsTools, skills: [], knowledge: [] },
  manager: { tools: [...opsTools, 'roster_prepare_change'], skills: [], knowledge: [] },
  employee: {
    tools: [...timeTools, 'roster_scope', 'roster_daily', 'roster_employee',
      ...leaveReadTools, 'leave_prepare_request', ...knowledgeTools],
    skills: [], knowledge: [],
  },
}

export const baseAgentTools = [
  { name: 'agent_base_list', label: 'ดู Base Agent ของทุกตำแหน่ง' },
  { name: 'agent_base_get', label: 'อ่าน Base Agent ของตำแหน่งหนึ่งแบบเต็ม' },
  { name: 'agent_base_prepare', label: 'เตรียมร่างแก้ไขหรือคืนค่า Base Agent เพื่อให้ Super Admin ยืนยันในหน้า Plugin' },
] as const

export type BaseAgentOperation = 'update' | 'reset'
// A model can prepare this draft, but only the Agent System form can save it.
export interface BaseAgentDraft {
  operation: BaseAgentOperation
  role: Role
  revision?: string
  base: BaseAgentInput
}
export const baseAgentOperations: Record<BaseAgentOperation, string> = {
  update: 'แก้ไข Base Agent', reset: 'คืนค่า Base Agent เริ่มต้น',
}

export const isBaseAgentRole = (value: unknown): value is Role => (roles as readonly string[]).includes(value as string)
const shortText = (value: unknown, max: number) => typeof value === 'string' && !!value.trim() && value.trim().length <= max
// A missing list means "no restriction"; a present list must be well-formed.
const validAccessList = (value: unknown) => value === undefined ||
  (Array.isArray(value) && value.length <= maxAccessEntries && value.every(item => shortText(item, maxAccessIdLength)))
export const validBaseAgentInput = (body: unknown): body is BaseAgentInput => {
  if (!body || typeof body !== 'object') return false
  const { persona, instructions, focus, tools, skills, knowledge } = body as Partial<BaseAgentInput>
  return shortText(persona, maxAgentPersona) && shortText(instructions, maxAgentInstructions) &&
    Array.isArray(focus) && focus.length > 0 && focus.length <= maxAgentFocusItems &&
    focus.every(item => shortText(item, maxAgentFocusLength)) &&
    validAccessList(tools) && validAccessList(skills) && validAccessList(knowledge)
}
// One access list from an array or the model's comma-separated string.
export const accessList = (value: unknown): string[] | undefined => {
  const items = (typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : [])
    .map(item => typeof item === 'string' ? item.trim() : '').filter(Boolean)
  return items.length <= maxAccessEntries && items.every(item => item.length <= maxAccessIdLength) ? items : undefined
}
// Focus areas for one base agent, from an array or the model's comma string.
export const baseAgentFocus = (value: unknown): string[] | undefined => {
  const list = typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : []
  const focus = list.map(item => typeof item === 'string' ? item.trim() : '').filter(Boolean)
  return focus.length && focus.length <= maxAgentFocusItems && focus.every(item => item.length <= maxAgentFocusLength) ? focus : undefined
}
export const baseAgentLabel = (role: Role) => roleLabels[role]
