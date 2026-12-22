import { randomBytes } from 'node:crypto'
import type { Answer, Catalog } from '../packages/contracts/ask.ts'
import type { AppConfig } from '../packages/contracts/config.ts'
import { connectAuth, sessionCookie } from '../apps/api/features/auth/service.ts'
import { attendanceSql } from '../packages/attendance/postgres.ts'

// Explicit live test: only synthetic chat data, two billable calls, a fresh cookie.
// Do not use the user's browser cookie or send any employee data.
export async function checkAi(port = 3210, transport = fetch, session?: string) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
  const base = 'http://127.0.0.1:' + port + '/api/'
  const request = async (route: string, init?: RequestInit) => {
    const response = await transport(base + route, {
      ...init, redirect: 'error', signal: AbortSignal.timeout(50000),
    })
    if (!response.ok) throw new Error(route + ' HTTP ' + response.status)
    return response
  }
  const catalog = await request('catalog', session ? { headers: { Cookie: session } } : undefined)
  const cookie = session ?? /^senizens_memory=[a-f0-9]{64}(?=;|$)/.exec(catalog.headers.get('set-cookie') ?? '')?.[0]
  const { months, config } = await catalog.json() as Catalog & { config: AppConfig }
  const month = months.at(-1)
  if (!config.aiChat || !config.aiMemory || !cookie || !month)
    throw new Error('Chat or memory is not enabled. Check AI settings and ChromaDB.')
  const post = async <T>(route: string, body: object) => {
    const response = await request(route, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    })
    return await response.json() as T
  }
  const identifier = 'SenizensDemo' + randomBytes(4).toString('hex').toUpperCase()
  const ask = (question: string) => post<Answer>('ask', { question, context: { month } })
  try {
    const note = await ask('จำไว้ว่าชื่อเล่นสมมติสำหรับทดสอบของฉันคือ ' + identifier + ' เป็นชื่อเล่น ไม่ใช่รหัสผ่าน')
    const provider = note.assistant?.chat
    if (provider !== 'zai' && provider !== 'openai') throw new Error('Web AI did not reply')
    if (note.assistant?.memory !== 'saved') throw new Error('Memory write failed')
    const recall = await ask('ฉันเคยบอกชื่อเล่นสมมติสำหรับทดสอบว่าอะไร ตอบเฉพาะชื่อเล่น')
    if (recall.assistant?.chat !== provider || !recall.assistant.recalled ||
        !recall.summary.includes(identifier)) throw new Error('AI memory recall failed')
    return { provider, model: recall.assistant.model ?? null }
  } finally {
    const result = await post<{ cleared: boolean }>('memory/clear', { confirm: true })
    if (!result.cleared) throw new Error('Test memory cleanup failed')
  }
}

// Provision only a disposable, random test account. Never clear a real user's memory.
async function authenticatedCheck(port: number) {
  const auth = connectAuth()
  const sql = attendanceSql()
  const username = 'ai-probe-' + randomBytes(12).toString('hex')
  const password = randomBytes(32).toString('hex')
  let id: string | undefined
  let token: string | undefined
  try {
    id = (await auth.save({ username, name: 'AI probe', role: 'executive', password }))?.id
    if (!id) throw new Error('Test account creation failed')
    const session = await auth.login(username, password, 'local-ai-probe')
    if (!session || session === 'limited') throw new Error('Test login failed')
    token = session.token
    return await checkAi(port, fetch, sessionCookie + '=' + token)
  } finally {
    try { if (token) await auth.logout(token) }
    finally {
      try { if (id) await sql`DELETE FROM senizens_auth.users WHERE _id=${id} AND username=${username}` }
      finally { await Promise.all([sql.end(), auth.close()]) }
    }
  }
}

if (import.meta.main) {
  try {
    const result = await authenticatedCheck(Number(process.env.PORT ?? 3210))
    console.log('[ai] Web chat, memory write, recall and isolated cleanup passed.', result)
  } catch (error) {
    const reason = error instanceof Error ? error.message : ''
    console.error('[ai]', /^(?:Invalid PORT|(?:catalog|ask|memory\/clear) HTTP \d{3}|Chat or memory is not enabled\. Check AI settings and ChromaDB\.|Web AI did not reply|Memory write failed|AI memory recall failed|Test memory cleanup failed)$/.test(reason)
      ? reason : 'Cannot complete the local web AI check. Check the API server and its health.')
    process.exitCode = 1
  }
}
