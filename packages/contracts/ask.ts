import type { AccountDraft } from './accounts.ts'
import type { PluginId } from './plugins.ts'
import type { RosterDraft } from './roster.ts'
import type { LeaveDraft } from './leave.ts'
import type { SkillDraft } from './skills.ts'
import type { BaseAgentDraft } from './agent-base.ts'
import type { InstructionDraft } from './instructions.ts'

export const maxQuestion = 500

export interface Context {
  month: string
  department?: string
  employee?: string
  day?: number
  shift?: 'D' | 'N' | 'M'
}

export interface AskRequest {
  question: string
  context: Context
  plugin?: PluginId
  preview?: boolean
  accountHistory?: { question: string; reply: string }[]
}

export interface Source {
  label: string
  filename: string
  count: number
  note: string
}

export interface Catalog {
  months: string[]
  departments: string[]
  sources: Source[]
  issues: string[]
}

export interface Grid {
  columns: string[]
  rows: string[][]
}

export type ExecutiveCard =
  | { kind: 'kpi'; title: string; value: number; unit: string; detail?: string }
  | { kind: 'bar'; title: string; items: { label: string; value: number }[]; unit: string }
  | { kind: 'table'; title: string; data: Grid }
  | { kind: 'insight' | 'action'; title: string; text: string }

export type CardSource = { id: string; card: Extract<ExecutiveCard, { kind: 'kpi' | 'bar' | 'table' }> }

export interface ExecutiveReply {
  title: string
  summary: string
  cards: ExecutiveCard[]
  suggestions: string[]
}

export interface Answer {
  accountDraft?: AccountDraft
  rosterDraft?: RosterDraft
  leaveDraft?: LeaveDraft
  skillDraft?: SkillDraft
  agentDraft?: BaseAgentDraft
  instructionDraft?: InstructionDraft
  clarify?: boolean
  conversational?: boolean
  assistant?: {
    reply?: string
    chat: 'local' | 'qwen' | 'openai' | 'zai' | 'unavailable'
    model?: string
    memory: 'off' | 'saved' | 'unavailable' | 'read'
    recalled: number
  }
  title: string
  context: Context
  summary: string
  cards?: ExecutiveCard[]
  advice?: string
  chart?: { label: string; hours: number }[]
  change?: string
  table?: Grid
  evidence?: Grid
  suggestions: string[]
  // Knowledge-base documents the agent drew on for this answer.
  knowledge?: { title: string; filename: string }[]
}

const thaiMonths = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
]

export function monthLabel(month: string, year = false) {
  const [yyyy, mm] = month.split('-')
  return thaiMonths[Number(mm) - 1] + (year ? ' ' + yyyy : '')
}

export function dayLabel(date: string) {
  return Number(date.slice(8)) + ' ' + monthLabel(date)
}

export const numberText = (value: number) => value.toLocaleString('th-TH', { maximumFractionDigits: 1 })

export const prompts = {
  overview: 'พ.ย. แผนกไหนมี OT สูงผิดปกติ เพราะอะไร และควรทำอย่างไร?',
  compare: 'เปรียบเทียบ OT ทุกแผนก',
  people: 'ใครมี OT สูงสุด?',
  days: 'วันไหนมี OT มากที่สุด?',
  method: 'วิธีคิด OT เป็นอย่างไร?',
  leave: 'เกี่ยวกับการลาหรือเปล่า?',
  target: 'ถ้าลด OT 30% ต้องลดกี่ชั่วโมง?',
  cover: 'ดูเวรวันหยุด',
}
