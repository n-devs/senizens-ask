import { createLogger } from '@elitjs/log/browser'
import type { AskRequest, Answer, Catalog } from '../../../packages/contracts/ask.ts'
import type { AppConfig } from '../../../packages/contracts/config.ts'
import type { Analysis } from '../../../packages/contracts/analysis.ts'

const log = createLogger('senizens:web')

async function request<T>(url: string, data?: unknown): Promise<T> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(url === '/api/ask' ? 35000 : 15000),
      ...(data
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
        : {}),
    })
    if (!response.ok) throw new Error('Request failed')
    log.info('received', url, response.status)
    return await response.json()
  } catch (error) {
    log.error('request failed', url)
    throw error
  }
}

export const loadCatalog = () => request<Catalog & { config: AppConfig }>('/api/catalog')
export const ask = (input: AskRequest) => request<Answer>('/api/ask', input)
export const loadAnalysis = () => request<Analysis>('/api/analysis')
export const clearMemory = () => request<{ cleared: boolean }>('/api/memory/clear', { confirm: true })
