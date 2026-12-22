import type { Context, Answer } from '../../../../packages/contracts/ask.ts'
import type { Assistant } from '../assistant/service.ts'
import type { AccountToolSession } from './tools.ts'
import { knowledgeRefs, type KnowledgeHit } from '../../../../packages/contracts/knowledge.ts'
import type { AgentContext } from '../auth/policy.ts'

export async function answerAccountQuestion(
  assistant: Assistant, enabled: boolean, question: string, context: Context, tools: AccountToolSession, history?: unknown,
  knowledge: KnowledgeHit[] = [], agent?: AgentContext,
): Promise<Answer> {
  const fallback: Answer = {
    context, conversational: true, title: 'Personal AI Agent',
    summary: 'ระบบ AI ยังไม่พร้อมใช้งาน กรุณาเปิด Plugin ที่ต้องการเพื่อดูข้อมูลผ่านหน้าจอ',
    suggestions: [], assistant: { chat: 'unavailable', memory: 'off', recalled: 0 },
  }
  // Secret entry happens in the password form, never in a model prompt.
  const secret = /\b(?:sk-[\w.-]{10,}|Bearer\s+[\w.-]{10,})|(?:password|รหัสผ่าน|api[_ -]?key)\s*[:=]\s*\S+/i
  if (secret.test(question))
    return { ...fallback, summary: 'กรุณาอย่าส่งรหัสผ่านหรือคีย์ในแชต ให้กรอกในช่องรหัสผ่านของ Account Manager เท่านั้น' }
  const chat = enabled ? assistant.chat : undefined
  if (!chat) return fallback
  try {
    // Keep a small amount of tab-local context for follow-up questions without
    // persisting account details in the vector store. Never trust it for RBAC.
    const previous = Array.isArray(history) ? history.slice(-2).flatMap(item =>
      typeof item?.question === 'string' && typeof item?.reply === 'string' &&
      !secret.test(item.question) && !secret.test(item.reply)
        ? [{ question: item.question.slice(0, 300), reply: item.reply.slice(0, 500) }] : []) : []
    const excerpts = knowledge.map(({ title, filename, text }) => ({ title, filename, text }))
    const input = previous.length || excerpts.length
      ? JSON.stringify({ ...(previous.length ? { previous } : {}), ...(excerpts.length ? { knowledge: excerpts } : {}), question })
      : question
    const result = await chat.accounts(input, tools, agent)
    return {
      ...result, context, conversational: true, assistant: { chat: chat.provider, model: chat.model, memory: 'off', recalled: 0 },
      ...(knowledge.length || tools.knowledge?.length ? { knowledge: knowledgeRefs([...knowledge, ...(tools.knowledge ?? [])]) } : {}),
    }
  } catch {
    // Tool work is read-only even if the provider fails mid-turn.
    return { ...fallback, cards: tools.cards, summary: 'AI ตอบไม่สำเร็จ ยังไม่มีการบันทึกการเปลี่ยนแปลง กรุณาลองใหม่หรือเปิด Plugin โดยตรง' }
  }
}
