import { createLogger } from '@elitjs/log'
import { randomBytes } from 'node:crypto'
import type { Answer } from '../../../../packages/contracts/ask.ts'
import type { AppConfig } from '../../../../packages/contracts/config.ts'
import { chroma, type Memory, type MemoryStore } from './chroma.ts'
import { qwen, qwenError } from './qwen.ts'
import type { QwenRunner } from './qwencloud-cli.ts'

const log = createLogger('senizens:assistant')
export interface Assistant {
  memory?: MemoryStore
  chat?: ReturnType<typeof qwen>
  keyIssue?: 'token-plan' | 'missing-key' | 'invalid-key'
}

export function connectAssistant(env = process.env, run?: QwenRunner): Assistant {
  const key = env.QWEN_API_KEY?.trim()
  const keyIssue = !key ? 'missing-key' : key.startsWith('sk-sp-') ? 'token-plan'
    : /^sk-\S+$/.test(key) ? undefined : 'invalid-key'
  if (keyIssue && key) log.warn('Qwen chat disabled. Set a Singapore Pay-as-you-go key in QWEN_API_KEY.')
  return {
    memory: env.CHROMA_URL ? chroma(env.CHROMA_URL) : undefined,
    chat: key && !keyIssue ? qwen(key, env.QWEN_MODEL || undefined, run) : undefined,
    keyIssue,
  }
}

export async function assistantHealth(services: Assistant, flags: Partial<AppConfig>) {
  // Reading health must never start a billable chat or use a browser's memories.
  const qwen = flags.aiChat === false ? 'disabled' : services.chat?.status() ?? services.keyIssue ?? 'missing-key'
  if (flags.aiMemory === false) return { qwen, chroma: 'disabled' }
  if (!services.memory) return { qwen, chroma: 'not-configured' }
  try {
    const rows = await services.memory.recall(randomBytes(32).toString('hex'), 'ตรวจความจำ')
    return { qwen, chroma: rows.length === 0 ? 'ready' : 'unavailable' }
  } catch {
    return { qwen, chroma: 'unavailable' }
  }
}

function redact(text: string) {
  return text.replace(/\b(?:sk-[\w.-]{10,}|Bearer\s+[\w.-]{10,})/gi, '[ปิดบังคีย์]')
}

export async function assist(
  services: Assistant,
  config: AppConfig,
  owner: string,
  text: string,
  calculate: (notes: string[]) => Answer,
): Promise<Answer> {
  const store = config.aiMemory && owner ? services.memory : undefined
  const chat = config.aiChat ? services.chat : undefined
  if (!store && !chat) return calculate([])
  const question = redact(text.trim())
  const recall = /จำได้ไหม|เคยถาม|เคยบอก|เคยคุย|ถาม.*ก่อนหน้า|ก่อนหน้า.*ถามอะไร|คุย.*ครั้งก่อน|ความจำของฉัน|ให้จำอะไร|what did i (ask|say)/i.test(question)
  const note = /^(?:ช่วย)?(?:จดจำ|จำไว้|จำว่า|บันทึกไว้|เรียกฉัน|เรียกผม|remember\b)/i.test(question)
  const status: NonNullable<Answer['assistant']> = {
    chat: 'local', memory: 'off', recalled: 0,
  }
  let memories: Memory[] = []
  if (store) {
    try {
      memories = await store.recall(owner, question)
      status.recalled = memories.length
      status.memory = 'read'
    } catch {
      log.warn('Memory retrieval unavailable')
      status.memory = 'unavailable'
    }
  }
  const result = calculate(memories.filter((item) => item.note).map((item) => item.question))
  const conversational = recall || note || result.clarify
  if (chat) {
    try {
      status.reply = redact(await chat(question, conversational ? null : result, memories))
      status.chat = 'qwen'
    } catch (error) {
      log.warn('Qwen unavailable, using local response', { reason: qwenError(error) })
      status.chat = 'unavailable'
    }
  }
  // Recall requests must not displace the last meaningful turn.
  if (store && !recall && status.memory === 'read' && (!result.clarify || note || status.reply)) {
    try {
      const facts = conversational ? '' : result.title + ' ' + result.summary
      const reply = [facts, status.reply].filter(Boolean).join('\n')
      await store.remember(owner, { question, reply: reply.slice(0, 600), at: Date.now(), note })
      status.memory = 'saved'
    } catch {
      log.warn('Memory write unavailable')
      status.memory = 'unavailable'
    }
  }
  if (conversational && (status.reply || note || recall)) {
    const recallText = memories.length
      ? 'ข้อความที่พบในความจำ\n' + memories.reverse().map((item) => '• ' + item.question).join('\n')
      : 'ยังไม่พบข้อความก่อนหน้าในความจำ'
    const summary = status.reply ?? (status.memory === 'unavailable' || status.memory === 'off'
      ? 'ยังใช้ความจำไม่ได้ในขณะนี้'
      : recall ? recallText : 'บันทึกไว้สำหรับการสนทนาครั้งถัดไปแล้ว')
    return {
      context: result.context,
      title: recall || note ? 'ความจำในการสนทนา' : 'ผู้ช่วย OT',
      summary, suggestions: [], conversational: true,
      assistant: { ...status, reply: undefined },
    }
  }
  return { ...result, assistant: status }
}
