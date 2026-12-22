import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { createHash, randomBytes } from 'node:crypto'
import { maxQuestion } from '../../../../packages/contracts/ask.ts'
import type { AskRequest } from '../../../../packages/contracts/ask.ts'
import type { Dataset } from '../../../../packages/attendance/model.ts'
import { answer } from './answer.ts'
import { localAnswer } from './card-data.ts'
import type { AppConfig } from '../../../../packages/contracts/config.ts'
import { assist, searchKnowledge, type Assistant } from '../assistant/service.ts'
import { actor } from '../auth/routes.ts'
import { agentContext, agentOwner, forbiddenQuestion, scopedContext, scopedDataset } from '../auth/policy.ts'
import { createAccountTools } from '../accounts/tools.ts'
import { answerAccountQuestion } from '../accounts/agent.ts'
import { isAdministrator } from '../../../../packages/contracts/auth.ts'
import { readToken, type AuthService } from '../auth/service.ts'
import type { PluginService } from '../plugins/service.ts'
import { pluginTools } from '../plugins/agent.ts'
import { pluginManifest } from '../../../../packages/contracts/plugins.ts'
import type { Explorers } from '../databases/routes.ts'
import type { RosterStore } from '../roster/service.ts'
import type { LeaveStore } from '../leave/service.ts'
import type { SkillService } from '../skills/service.ts'
import type { AgentBaseService } from '../agents/service.ts'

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
  requireAuth = false,
  auth?: AuthService,
  plugins?: PluginService,
  databases: Explorers = {},
  roster?: RosterStore,
  leave?: LeaveStore,
  skills?: SkillService,
  agents?: AgentBaseService,
) {
  async function resources(ctx: ServerRouteContext) {
    if (requireAuth && !actor(ctx)) { ctx.res.json({ error: 'กรุณาเข้าสู่ระบบ' }, 401); return }
    try {
      const [db, config] = await Promise.all([readDataset(), readConfig()])
      const effective = {
        ...config,
        aiChat: config.aiChat && !!services.chat,
        aiMemory: config.aiMemory && !!services.memory,
      }
      const user = actor(ctx)
      return { db: user ? scopedDataset(db, user) : db, full: db, user, config: effective }
    } catch {
      ctx.res.json({ error: 'โหลดข้อมูลหรือการตั้งค่าไม่ได้ กรุณาลองอีกครั้ง' }, 503)
    }
  }
  router.get('/api/catalog', async (ctx: ServerRouteContext) => {
    const data = await resources(ctx)
    if (!data) return
    const { db, config, user } = data
    if (config.aiMemory && !user) memoryOwner(ctx)
    const activePlugins = user && plugins ? (await plugins.catalog(user, true)).filter(plugin => plugin.enabled).map(plugin => plugin.id) : undefined
    // The dataset is already role-scoped; administrators hold no OT scope now
    // that the analyst plugin is gone.
    ctx.res.json({ ...db.catalog, config, ...(user ? { user } : {}), activePlugins })
  })
  router.post('/api/memory/clear', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (requireAuth && !user) { ctx.res.json({ error: 'กรุณาเข้าสู่ระบบ' }, 401); return }
    const owner = user ? agentOwner(user, scopedDataset(await readDataset(), user)) : memoryOwner(ctx, false)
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
    const data = await resources(ctx)
    if (!data) return
    const { db, config, user, full } = data
    // The live Base Agent overrides the factory baseline on every question,
    // so a Super Admin update reaches every agent of the role immediately.
    const baseAgent = user && agents ? await agents.baseFor(user.role) : null
    const withBase = <T extends ReturnType<typeof agentContext>>(context: T) => baseAgent
      ? { ...context, persona: baseAgent.persona, instructions: baseAgent.instructions, focus: baseAgent.focus } : context
    const selected = body?.plugin === undefined ? undefined : pluginManifest(body.plugin)?.id
    if (body?.plugin !== undefined && (!selected || !user || !plugins || !await plugins.canUse(user, selected))) {
      res.json({ error: 'Plugin unavailable for this account' }, 403); return
    }
    // Administrators hold no OT scope since the analyst plugin was removed,
    // so they stay on the account-agent path; every other signed-in role
    // keeps the deterministic OT calculator scoped to their permissions.
    if (user && auth && (selected || isAdministrator(user.role))) {
      // The account agent does not use OT context or attendance memory.
      const request = body && { ...body, context: { month: body.context?.month } }
      if (!valid(request, db)) { res.json({ error: 'กรุณาตรวจคำถาม' }, 400); return }
      const token = readToken(String(ctx.headers.cookie ?? ''))
      const tools = plugins ? await pluginTools(plugins, auth, readDataset, readConfig, user, token, selected, { databases, knowledge: services.knowledge, context: request.context, roster, leave, skills, agents }) : createAccountTools(auth, readDataset, user, token)
      const accountEnabled = !tools.definitions || tools.definitions.some(tool => tool.name === 'account_summary')
      const history = !selected && user.role !== 'superadmin' && accountEnabled && (!plugins || await plugins.canUse(user, 'knowledge-base')) ? request.accountHistory : undefined
      const knowledge = config.aiChat && !request.preview && (!selected || selected === 'knowledge-base') &&
        (!plugins || await plugins.canUse(user, 'knowledge-base'))
        ? await searchKnowledge(services, request.question, user.role, baseAgent?.knowledge?.length ? baseAgent.knowledge : undefined) : []
      const identity = withBase(agentContext(user, selected === 'time-attendance'))
      const pluginIdentity = selected === 'leave-management' && isAdministrator(user.role) ? { ...identity, scope: 'อ่านรายงานวันลาตามสิทธิ์ Plugin ไม่อนุมัติคำขอ' }
        : selected === 'roster-management' && isAdministrator(user.role) ? { ...identity, scope: 'อ่านตารางเวรตามสิทธิ์ Plugin' } : identity
      const result = await answerAccountQuestion(services, config.aiChat && !request.preview, request.question, request.context, tools, history,
        knowledge, pluginIdentity)
      res.json(config.suggestions ? result : { ...result, suggestions: [] })
      return
    }
    if (user && body && typeof body.question === 'string' && body.context && forbiddenQuestion(body.question, body.context, full, db, user)) {
      res.json({ error: 'คำถามนี้อยู่นอกขอบเขตสิทธิ์ของคุณ' }, 403); return
    }
    const request = user && body?.context ? { ...body, context: scopedContext(body.context, user) } : body
    if (!valid(request, db)) {
      res.json({ error: 'กรุณาตรวจคำถามและช่วงข้อมูล' }, 400)
      return
    }
    const owner = config.aiMemory && !request.preview && selected !== 'knowledge-base' ? user ? agentOwner(user, db) : memoryOwner(ctx) : ''
    const calculate = (notes: string[]) => selected === 'knowledge-base'
      ? { title: 'คลังความรู้องค์กร', summary: 'ไม่พบคำตอบในคลังความรู้', context: request.context, suggestions: [], clarify: true }
      : isAdministrator(user?.role)
      ? { title: 'ผู้ช่วยดูแลระบบ', summary: 'บัญชีผู้ดูแลระบบจัดการบัญชีและสิทธิ์ได้ แต่ไม่มีสิทธิ์อ่านข้อมูล OT', context: request.context, suggestions: [] }
      : answer(db, request, notes, user?.role === 'employee' ? { department: user.department, employee: user.employee }
        : user?.role === 'manager' ? { department: user.department } : undefined)
    const tools = user && auth && plugins && config.aiChat && !request.preview ?
      await pluginTools(plugins, auth, readDataset, readConfig, user, readToken(String(ctx.headers.cookie ?? '')), selected,
        { databases, knowledge: services.knowledge, context: request.context, roster, leave, skills, agents }) : undefined
    // Retrieval is both plugin-gated and audience-scoped.
    const allowKnowledge = !selected || selected === 'knowledge-base'
      ? !user || !plugins || await plugins.canUse(user, 'knowledge-base')
      : false
    const result = request.preview
      ? localAnswer(calculate([]))
      : await assist(services, config, owner, request.question, calculate, user ? withBase(agentContext(user)) : undefined, user?.role,
        { tools, allowKnowledge, knowledge: baseAgent?.knowledge?.length ? baseAgent.knowledge : undefined })
    if (result.conversational) result.context = request.context
    if (user) result.context = scopedContext(result.context, user)
    res.json(config.suggestions ? result : { ...result, suggestions: [] })
  })
}
