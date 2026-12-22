import { createLogger } from '@elitjs/log/browser'
import type { AskRequest, Answer, Catalog } from '../../../packages/contracts/ask.ts'
import type { AppConfig, ConfigKey } from '../../../packages/contracts/config.ts'
import type { Analysis } from '../../../packages/contracts/analysis.ts'
import type { UserInput, UserProfile } from '../../../packages/contracts/auth.ts'
import type { Role } from '../../../packages/contracts/auth.ts'
import type { PluginAction, PluginId, PluginManifest, PluginStatus } from '../../../packages/contracts/plugins.ts'
import type { TimeAttendanceScope, TimeAttendanceQuery, TimeAttendanceReport } from '../../../packages/contracts/time-attendance.ts'
import type { RosterDraft, RosterMatrix, RosterQuery, RosterQueue, RosterReport, RosterRequest, RosterScope, RosterState } from '../../../packages/contracts/roster.ts'
import type { LeaveDraft, LeaveInput, LeaveQuery, LeaveRecord, LeaveReport, LeaveScope } from '../../../packages/contracts/leave.ts'
import type { KnowledgeDocument, KnowledgeHit } from '../../../packages/contracts/knowledge.ts'
import type { Skill, SkillInput } from '../../../packages/contracts/skills.ts'
import type { BaseAgent, BaseAgentInput } from '../../../packages/contracts/agent-base.ts'
import type { Instruction, InstructionInput } from '../../../packages/contracts/instructions.ts'

const log = createLogger('senizens:web')

export class ApiError extends Error {
  readonly status: number
  constructor(status: number) { super('Request failed'); this.status = status }
}
export async function request<T>(url: string, data?: unknown): Promise<T> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(url === '/api/ask' ? 90000 : 15000),
      ...(data
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
        : {}),
    })
    if (!response.ok) {
      if (response.status === 401 && !url.startsWith('/api/auth/') && typeof window !== 'undefined') window.location.reload()
      throw new ApiError(response.status)
    }
    log.info('received', url, response.status)
    return await response.json()
  } catch (error) {
    log.error('request failed', url)
    throw error
  }
}

export const loadCatalog = () => request<Catalog & { config: AppConfig; user?: UserProfile; activePlugins?: PluginId[] }>('/api/catalog')
export const ask = (input: AskRequest) => request<Answer>('/api/ask', input)
export const loadTimeAttendance = () => request<TimeAttendanceScope>('/api/time-attendance')
export const loadTimeAttendanceReport = (query: TimeAttendanceQuery) => request<TimeAttendanceReport>('/api/time-attendance/report', query)
export const loadRoster = () => request<RosterScope>('/api/roster')
export const loadRosterReport = (query: RosterQuery) => request<RosterReport>('/api/roster/report', query)
export const loadRosterMatrix = (query: RosterQuery) => request<RosterMatrix>('/api/roster/matrix', query)
export const loadRosterQueue = (query: { month: string; state?: RosterState; limit?: number; offset?: number }) => request<RosterQueue>('/api/roster/requests', query)
export const prepareRosterChange = (input: Pick<RosterDraft, 'employee' | 'date' | 'shift' | 'reason'>) => request<RosterDraft>('/api/roster/prepare', input)
export const submitRosterChange = ({ department: _, ...input }: RosterDraft) => request<RosterRequest>('/api/roster/submit', input)
export const decideRosterChange = (id: string, decision: Exclude<RosterState, 'pending'>, note: string) => request<RosterRequest>('/api/roster/decide', { id, decision, note })
export const loadLeave = () => request<LeaveScope>('/api/leave')
export const loadLeaveReport = (query: LeaveQuery) => request<LeaveReport>('/api/leave/report', query)
export const prepareLeaveRequest = (input: LeaveInput) => request<LeaveDraft>('/api/leave/prepare', input)
export const submitLeaveRequest = ({ startsOn, endsOn, type, batch }: LeaveDraft) => request<LeaveRecord>('/api/leave/submit', { startsOn, endsOn, type, batch })
export const decideLeaveRequest = (id: string, decision: 'approved' | 'rejected' | 'cancelled', note: string) => request<LeaveRecord>('/api/leave/decide', { id, decision, note })
export const loadAnalysis = () => request<Analysis>('/api/analysis')
export const clearMemory = () => request<{ cleared: boolean }>('/api/memory/clear', { confirm: true })
export const me = () => request<{ user: UserProfile }>('/api/auth/me')
export const login = (username: string, password: string) => request<{ user: UserProfile }>('/api/auth/login', { username, password })
export const logout = () => request<{ ok: boolean }>('/api/auth/logout', {})
export const loadUsers = () => request<{ users: UserProfile[]; departments: string[]; employees: { id: string; department: string }[] }>('/api/admin/users')
export const saveUser = (user: UserInput, id?: string, revision?: string) => request<{ user: UserProfile }>('/api/admin/users', { user, id, revision })
export const loadSystemConfig = () => request<{ config: AppConfig; writable: boolean }>('/api/system/config')
export const saveSystemConfig = (key: ConfigKey, value: unknown) => request<{ config: AppConfig }>('/api/system/config', { key, value })
export interface PluginCatalog {
  plugins: PluginStatus[]
  policies?: (PluginManifest & { allowedRoles: Role[] })[]
}
export const loadPlugins = () => request<PluginCatalog>('/api/plugins')
export const changePlugin = (id: PluginId, action: PluginAction) => request<PluginCatalog>('/api/plugins/state', { id, action })
export const changePluginPolicy = (id: PluginId, roles: Role[]) => request<PluginCatalog>('/api/plugins/policy', { id, roles })

export const loadSkills = () => request<{ skills: Skill[] }>('/api/skills')
export const createSkill = (skill: SkillInput) => request<{ skill: Skill }>('/api/skills', skill)
export const updateSkill = (id: string, revision: string, skill: SkillInput) => request<{ skill: Skill }>('/api/skills/update', { id, revision, ...skill })
export const changeSkillState = (id: string, revision: string, active: boolean) => request<{ skill: Skill }>('/api/skills/state', { id, revision, active })
export const deleteSkill = (id: string, revision: string) => request<{ removed: boolean }>('/api/skills/delete', { id, revision })

export const loadAgentBases = () => request<{ agents: BaseAgent[] }>('/api/agents')
export const updateAgentBase = (role: string, revision: string, base: BaseAgentInput) => request<{ agent: BaseAgent }>('/api/agents/update', { role, revision, ...base })
export const resetAgentBase = (role: string, revision: string) => request<{ agent: BaseAgent }>('/api/agents/reset', { role, revision })

export const loadInstructions = () => request<{ instructions: Instruction[] }>('/api/instructions')
export const createInstruction = (instruction: InstructionInput) => request<{ instruction: Instruction }>('/api/instructions', instruction)
export const updateInstruction = (id: string, revision: string, instruction: InstructionInput) => request<{ instruction: Instruction }>('/api/instructions/update', { id, revision, ...instruction })
export const changeInstructionState = (id: string, revision: string, active: boolean) => request<{ instruction: Instruction }>('/api/instructions/state', { id, revision, active })
export const deleteInstruction = (id: string, revision: string) => request<{ removed: boolean }>('/api/instructions/delete', { id, revision })

export interface KnowledgeCatalog { documents: KnowledgeDocument[]; formats: string[]; maxBytes: number }
export const loadKnowledge = () => request<KnowledgeCatalog>('/api/knowledge')
export const deleteKnowledge = (id: string) => request<{ documents: KnowledgeDocument[] }>('/api/knowledge/delete', { id })
export const searchKnowledge = (query: string, role: Role) => request<{ hits: KnowledgeHit[] }>('/api/knowledge/search', { query, role })

// Uploads one file as raw bytes; the server scans its text into ChromaDB.
// Errors carry the server's message (unsupported type, empty PDF, too large).
export async function importKnowledge(file: File, audience: Role[], title?: string) {
  const query = new URLSearchParams({ audience: audience.join(','), ...(title ? { title } : {}) })
  const response = await fetch('/api/knowledge/import?' + query, {
    method: 'POST', body: file, signal: AbortSignal.timeout(180000),
    headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? (response.status === 413 ? 'ไฟล์ใหญ่เกินกำหนด' : 'นำเข้าไม่สำเร็จ'))
  return body.document as KnowledgeDocument
}

// Database explorer plugins. Errors carry the server's message (SQL errors, bad filters).
export type DatabaseKind = 'postgres' | 'mongo' | 'redis' | 'chroma'
export async function dbRequest<T>(kind: DatabaseKind, path = '', body?: object): Promise<T> {
  const response = await fetch('/api/db/' + kind + (path ? '/' + path : ''), {
    signal: AbortSignal.timeout(20000),
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  const data = await response.json().catch(() => ({}))
  if (response.status === 401) window.location.reload()
  if (!response.ok) throw new Error(data.error ?? 'เชื่อมต่อฐานข้อมูลไม่สำเร็จ')
  return data as T
}
