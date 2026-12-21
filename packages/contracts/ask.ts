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
  preview?: boolean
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

export interface Answer {
  clarify?: boolean
  conversational?: boolean
  assistant?: {
    reply?: string
    chat: 'local' | 'qwen' | 'unavailable'
    memory: 'off' | 'saved' | 'unavailable' | 'read'
    recalled: number
  }
  title: string
  context: Context
  summary: string
  advice?: string
  chart?: { label: string; hours: number }[]
  change?: string
  table?: Grid
  evidence?: Grid
  suggestions: string[]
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
