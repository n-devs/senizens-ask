import { createLogger } from '@elitjs/log'
import type { Answer, ExecutiveReply } from '../../../../packages/contracts/ask.ts'
import { localAnswer, type CalculatedAnswer } from '../ask/card-data.ts'
import type { AppConfig } from '../../../../packages/contracts/config.ts'
import { chroma, chromaClient, type Memory, type MemoryStore } from './chroma.ts'
import { aiBase, openai, validAIKey, type OpenAITransport } from './openai.ts'
import { knowledgeStore, type KnowledgeStore } from '../knowledge/store.ts'
import type { Role } from '../../../../packages/contracts/auth.ts'
import { knowledgeRefs, type KnowledgeHit } from '../../../../packages/contracts/knowledge.ts'
import type { AgentContext } from '../auth/policy.ts'
import type { AccountToolSession } from '../accounts/tools.ts'

const log = createLogger('senizens:assistant')
export interface Assistant {
  memory?: MemoryStore
  knowledge?: KnowledgeStore
  chat?: ReturnType<typeof openai>
  keyIssue?: 'missing-key' | 'invalid-key' | 'invalid-endpoint'
}

export function connectAssistant(env = process.env, transport?: OpenAITransport): Assistant {
  const key = env.OPENAI_API_KEY?.trim()
  const base = aiBase(env.OPENAI_URI)
  const keyIssue = !base ? 'invalid-endpoint' : !key ? 'missing-key'
    : validAIKey(key, base) ? undefined : 'invalid-key'
  if (keyIssue && key) log.warn('AI chat disabled. Check OPENAI_API_KEY and OPENAI_URI.')
  // Agent memory and the knowledge base share one ChromaDB but never a collection.
  const client = env.CHROMA_URL ? chromaClient(env.CHROMA_URL) : undefined
  return {
    memory: client && env.CHROMA_URL ? chroma(env.CHROMA_URL, fetch, client) : undefined,
    knowledge: client && env.CHROMA_URL ? knowledgeStore(env.CHROMA_URL, fetch, client) : undefined,
    chat: key && !keyIssue ? openai(key, env.OPENAI_MODEL || undefined, transport, base) : undefined,
    keyIssue,
  }
}

export async function assistantHealth(services: Assistant, flags: Partial<AppConfig>) {
  // Reading health must never start a billable chat or use a browser's memories.
  const openai = flags.aiChat === false ? 'disabled' : services.chat?.status() ?? services.keyIssue ?? 'missing-key'
  if (flags.aiMemory === false) return { openai, chroma: 'disabled' }
  if (!services.memory) return { openai, chroma: 'not-configured' }
  try {
    // A heartbeat only: health checks must not create an agent's memory collection.
    await services.memory.ping()
    return { openai, chroma: 'ready' }
  } catch {
    return { openai, chroma: 'unavailable' }
  }
}

function redact(text: string) {
  return text.replace(/\b(?:sk-[\w.-]{10,}|Bearer\s+[\w.-]{10,})/gi, '[ปิดบังคีย์]')
}

// Knowledge the agent may use for this role, optionally narrowed to the
// Base Agent's document whitelist (never widened). A failing knowledge base
// never blocks an answer.
export async function searchKnowledge(services: Assistant, question: string, role: Role, allowed?: string[]): Promise<KnowledgeHit[]> {
  if (!services.knowledge) return []
  try {
    const hits = await services.knowledge.search(question, role)
    return allowed?.length ? hits.filter(hit => allowed.includes(hit.doc)) : hits
  } catch {
    log.warn('Knowledge base unavailable')
    return []
  }
}

// Without AI, a question the OT calculator cannot answer is answered from the knowledge base.
function knowledgeAnswer(context: Answer['context'], hits: KnowledgeHit[]): Answer {
  const excerpt = (text: string) => text.length > 420 ? text.slice(0, 420).trimEnd() + '…' : text
  return {
    context, conversational: true, suggestions: [],
    title: 'จากคลังความรู้ · ' + hits[0].title,
    summary: hits.slice(0, 3).map((hit) => '• ' + hit.title + '\n' + excerpt(hit.text)).join('\n\n'),
    knowledge: knowledgeRefs(hits),
  }
}

export async function assist(
  services: Assistant,
  config: AppConfig,
  owner: string,
  text: string,
  calculate: (notes: string[]) => CalculatedAnswer,
  agent?: AgentContext,
  role: Role = 'employee',
  options: { tools?: AccountToolSession; allowKnowledge?: boolean; knowledge?: string[] } = {},
): Promise<Answer> {
  const store = config.aiMemory && owner ? services.memory : undefined
  const chat = config.aiChat ? services.chat : undefined
  const question = redact(services.chat?.redactKey(text.trim()) ?? text.trim())
  // The knowledge base is the agent's primary source for organization knowledge.
  const hits = options.allowKnowledge !== false ? await searchKnowledge(services, question, role, options.knowledge) : []
  if (!store && !chat) {
    const local = calculate([])
    return local.clarify && hits.length ? knowledgeAnswer(local.context, hits) : localAnswer(local)
  }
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
  let generated: ExecutiveReply | undefined
  if (chat) {
    try {
      generated = await chat(question, conversational ? null : result, memories, agent, hits, options.tools)
      generated.title = redact(generated.title)
      generated.summary = redact(generated.summary)
      generated.suggestions = generated.suggestions.map(redact)
      generated.cards = generated.cards.map((card) => card.kind === 'insight' || card.kind === 'action'
        ? { ...card, title: redact(card.title), text: redact(card.text) } : card)
      status.chat = chat.provider
      status.model = chat.model
    } catch {
      log.warn('AI unavailable, using local response', { reason: chat.status() })
      status.chat = 'unavailable'
    }
  }
  // Recall requests must not displace the last meaningful turn.
  if (store && !recall && !options.tools?.rosterUsed && !options.tools?.leaveUsed && !options.tools?.skillUsed && !options.tools?.agentsUsed && !options.tools?.instructionsUsed && status.memory === 'read' && (!result.clarify || note || generated)) {
    try {
      const facts = conversational ? '' : result.title + ' ' + result.summary
      const raw = generated?.summary ?? facts
      const reply = redact(services.chat?.redactKey(raw) ?? raw)
      await store.remember(owner, { question, reply: reply.slice(0, 600), at: Date.now(), note })
      status.memory = 'saved'
    } catch {
      log.warn('Memory write unavailable')
      status.memory = 'unavailable'
    }
  }
  // Only the AI's presentation is displayed on a successful AI request. The
  // calculation remains a factual source and its evidence stays accessible.
  if (generated) return {
    ...generated,
    context: result.context,
    conversational: !!conversational,
    evidence: conversational ? undefined : result.evidence,
    assistant: status,
    ...(hits.length || options.tools?.knowledge?.length ? { knowledge: knowledgeRefs([...hits, ...(options.tools?.knowledge ?? [])]) } : {}),
  }
  if (conversational && (note || recall)) {
    const recallText = memories.length
      ? 'ข้อความที่พบในความจำ\n' + memories.reverse().map((item) => '• ' + item.question).join('\n')
      : 'ยังไม่พบข้อความก่อนหน้าในความจำ'
    const summary = status.memory === 'unavailable' || status.memory === 'off'
      ? 'ยังใช้ความจำไม่ได้ในขณะนี้'
      : recall ? recallText : 'บันทึกไว้สำหรับการสนทนาครั้งถัดไปแล้ว'
    return {
      context: result.context,
      title: recall || note ? 'ความจำในการสนทนา' : 'ผู้ช่วย OT',
      summary, suggestions: [], conversational: true,
      assistant: status,
    }
  }
  if (result.clarify && hits.length) return { ...knowledgeAnswer(result.context, hits), assistant: status }
  return { ...localAnswer(result), assistant: status }
}
