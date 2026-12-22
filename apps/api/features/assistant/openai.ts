import OpenAI from 'openai'
import type { Memory } from './chroma.ts'
import { availableCards, describeCards, type CalculatedAnswer } from '../ask/card-data.ts'
import { presentationInstruction, readPresentation } from './presentation.ts'
import { accountAgent } from './account-agent.ts'
import type { AccountToolSession } from '../accounts/tools.ts'
import type { KnowledgeHit } from '../../../../packages/contracts/knowledge.ts'
import type { AgentContext } from '../auth/policy.ts'

const openaiBase = 'https://api.openai.com/v1'
export const zaiBase = 'https://api.z.ai/api/paas/v4'
export const openaiEndpoint = openaiBase + '/responses'
export const defaultModel = 'gpt-6.2-sol'

export function aiBase(uri?: string) {
  const base = uri?.trim().replace(/\/+$/, '') || openaiBase
  return base === openaiBase || base === zaiBase ? base : undefined
}

export function validAIKey(key: string, base: string) {
  return base === zaiBase ? /^[\w-]+\.[\w-]+$/.test(key)
    : /^sk-\S+$/.test(key) && !key.startsWith('sk-sp-')
}
export type OpenAITransport = NonNullable<ConstructorParameters<typeof OpenAI>[0]>['fetch']

export function openaiError(error: unknown, provider = 'OpenAI') {
  if (error instanceof OpenAI.APIConnectionTimeoutError || (error instanceof Error && error.name === 'TimeoutError'))
    return 'timeout'
  if (error instanceof OpenAI.APIError && typeof error.status === 'number') {
    const code = error.code
    const known = code === 'insufficient_quota' || code === 'rate_limit_exceeded' ||
      code === 'model_not_found' || code === 'invalid_api_key'
    return provider + ' HTTP ' + error.status + (known ? ' (' + code + ')' : '')
  }
  return 'unavailable'
}

export function openai(apiKey: string, model?: string, transport?: OpenAITransport, uri?: string) {
  if (!apiKey.trim() || apiKey.trim().startsWith('sk-sp-'))
    throw new Error('OPENAI_API_KEY requires an OpenAI API key')
  const baseURL = aiBase(uri)
  if (!baseURL) throw new Error('Invalid OPENAI_URI')
  const zai = baseURL === zaiBase
  const provider: 'zai' | 'openai' = zai ? 'zai' : 'openai'
  const providerName = zai ? 'Z.ai' : 'OpenAI'
  const endpoint = baseURL + (zai ? '/chat/completions' : '/responses')
  const selectedModel = model?.trim() || (zai ? 'glm-5.4' : defaultModel)
  const redactKey = (text: string) => text.replaceAll(apiKey.trim(), '[redacted API key]')
  const client = new OpenAI({
    apiKey: apiKey.trim(), baseURL,
    timeout: 35000, maxRetries: 0, fetch: transport, logLevel: 'off',
  })
  async function complete(question: string, facts: CalculatedAnswer | null, memory: Memory[], agent?: AgentContext, knowledge: KnowledgeHit[] = [], tools?: AccountToolSession) {
    const sources = availableCards(facts)
    const input = {
      question,
      memory,
      agent,
      knowledge: knowledge.map(({ title, filename, text }) => ({ title, filename, text })),
      facts: facts && {
        title: facts.title, summary: facts.summary, advice: facts.advice,
        change: facts.change, month: facts.context.month, department: facts.context.department,
      },
      sources: describeCards(sources),
    }
    // The configured credential must never be copied into a prompt or response,
    // including when old memory already contains it.
    const payload = JSON.stringify(input, (_key, value) => typeof value === 'string' ? redactKey(value) : value)
    if (tools?.definitions?.length) return accountAgent(client, selectedModel, zai, payload, tools, redactKey, agent,
      { instructions: presentationInstruction, sources })
    const text = zai
      ? (await client.chat.completions.create({
        model: selectedModel,
        messages: [{ role: 'system', content: presentationInstruction }, { role: 'user', content: payload }],
        max_tokens: 2800, reasoning_effort: 'low', stream: false,
      })).choices[0]?.message.content
      : (await client.responses.create({
      model: selectedModel, instructions: presentationInstruction, input: payload,
      max_output_tokens: 2800, store: false,
      ...(selectedModel.startsWith('gpt-6.2') ? { reasoning: { effort: 'low' as const } } : {}),
    })).output_text
    if (typeof text !== 'string' || !text.trim()) throw new Error('Empty ' + providerName + ' reply')
    return readPresentation(text, sources, redactKey)
  }
  let status = 'untested'
  async function chat(...args: Parameters<typeof complete>) {
    try {
      const reply = await complete(...args)
      status = 'ready'
      return reply
    } catch (error) {
      status = openaiError(error, providerName)
      throw error
    }
  }
  async function accounts(question: string, tools: AccountToolSession, agent?: AgentContext) {
    try {
      const reply = await accountAgent(client, selectedModel, zai, question, tools, redactKey, agent)
      status = 'ready'
      return reply
    } catch (error) {
      status = openaiError(error, providerName)
      throw error
    }
  }
  return Object.assign(chat, { status: () => status, provider, endpoint, model: redactKey(selectedModel), redactKey, accounts })
}
