import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { createHash, randomBytes } from 'node:crypto'
import { maxQuestion } from '../../../../packages/contracts/ask.ts'
import type { AskRequest } from '../../../../packages/contracts/ask.ts'
import type { Dataset } from '../../../../packages/attendance/model.ts'
import { answer } from './answer.ts'
import type { AppConfig } from '../../../../packages/contracts/config.ts'
import { assist, type Assistant } from '../assistant/service.ts'

function memoryOwner({ headers, res }: ServerRouteContext, issue = true) {
  const cookie = String(headers.cookie ?? '')
  let id = /(?:^|;\s*)senizens_memory=([a-f0-9]{64})(?:;|$)/.exec(cookie)?.[1]
  if (!id) {
    if (!issue) return ''
    id = randomBytes(32).toString('hex')
    res.setHeader('Set-Cookie', 'senizens_memory=' + id + '; Path=/api; Max-Age=2592000; SameSite=Strict; HttpOnly')
  }
  return createHash('sha256').update(id).digest('hex')
}

function valid(body: unknown, db: Dataset): body is AskRequest {
  if (!body || typeof body !== 'object') return false
  const { question, context, preview } = body as Partial<AskRequest>
  if (preview !== undefined && typeof preview !== 'boolean') return false
  if (!context || typeof question !== 'string' || !question.trim() || question.length > maxQuestion)
    return false
  const { month, department, employee, day, shift } = context
  return (
    db.catalog.months.includes(month) &&
    (shift === undefined || ['D', 'N', 'M'].includes(shift)) &&
    (department === undefined || db.catalog.departments.includes(department)) &&
    (employee === undefined ||
      (db.employees.get(employee)?.department === department && db.employees.has(employee))) &&
    (day === undefined || (Number.isInteger(day) && day >= 1 && day <= 31))
  )
}

export function registerAsk(
  router: ServerRouter,
  readDataset: () => Promise<Dataset>,
  readConfig: () => Promise<AppConfig>,
  services: Assistant,
) {
  async function resources(res: ServerRouteContext['res']) {
    try {
      const [db, config] = await Promise.all([readDataset(), readConfig()])
      const effective = {
        ...config,
        aiChat: config.aiChat && !!services.chat,
        aiMemory: config.aiMemory && !!services.memory,
      }
      return { db, config: effective }
    } catch {
      res.json({ error: 'โหลดข้อมูลหรือการตั้งค่าไม่ได้ กรุณาลองอีกครั้ง' }, 503)
    }
  }
  router.get('/api/catalog', async (ctx: ServerRouteContext) => {
    const data = await resources(ctx.res)
    if (!data) return
    const { db, config } = data
    if (config.aiMemory) memoryOwner(ctx)
    ctx.res.json({ ...db.catalog, config })
  })
  router.post('/api/memory/clear', async (ctx: ServerRouteContext) => {
    const owner = memoryOwner(ctx, false)
    if (!owner || ctx.body?.confirm !== true || !services.memory) {
      ctx.res.json({ error: 'ยืนยันการล้างความจำของเบราว์เซอร์นี้ก่อน' }, 400)
      return
    }
    try {
      await services.memory.clear(owner)
      ctx.res.json({ cleared: true })
    } catch {
      ctx.res.json({ error: 'ล้างความจำไม่สำเร็จ' }, 503)
    }
  })
  router.post('/api/ask', async (ctx: ServerRouteContext) => {
    const { body, res } = ctx
    const data = await resources(res)
    if (!data) return
    const { db, config } = data
    if (!valid(body, db)) {
      res.json({ error: 'กรุณาตรวจคำถามและช่วงข้อมูล' }, 400)
      return
    }
    const owner = config.aiMemory && !body.preview ? memoryOwner(ctx) : ''
    const result = body.preview
      ? answer(db, body)
      : await assist(services, config, owner, body.question, (notes) => answer(db, body, notes))
    if (result.conversational) result.context = body.context
    res.json(config.suggestions ? result : { ...result, suggestions: [] })
  })
}
