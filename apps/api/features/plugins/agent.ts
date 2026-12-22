import type { Dataset } from '../../../../packages/attendance/model.ts'
import { isAdministrator, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { publicConfig, type AppConfig } from '../../../../packages/contracts/config.ts'
import { pluginToolDefinitions, type ToolDefinition } from '../../../../packages/contracts/plugin-tools.ts'
import type { PluginService } from './service.ts'
import { accountFunctions, createAccountTools, type AccountToolSession } from '../accounts/tools.ts'
import type { AuthService } from '../auth/service.ts'
import type { PluginId } from '../../../../packages/contracts/plugins.ts'
import type { Context, ExecutiveCard } from '../../../../packages/contracts/ask.ts'
import type { KnowledgeHit } from '../../../../packages/contracts/knowledge.ts'
import type { Explorers } from '../databases/routes.ts'
import type { KnowledgeStore } from '../knowledge/store.ts'
import { timeAttendanceTool } from '../time-attendance/agent.ts'
import { rosterTool } from '../roster/agent.ts'
import { leaveTool } from '../leave/agent.ts'
import { canApplyLeave, type LeaveStore } from '../leave/service.ts'
import type { RosterStore } from '../roster/service.ts'
import { canProposeRoster } from '../../../../packages/contracts/roster.ts'
import { databaseTool } from '../databases/agent.ts'
import { skillTool } from '../skills/agent.ts'
import type { SkillService } from '../skills/service.ts'
import { agentBaseTool } from '../agents/agent.ts'
import type { AgentBaseService } from '../agents/service.ts'
import { instructionTool } from '../instructions/agent.ts'
import type { InstructionService } from '../instructions/service.ts'
import { parseToolArgs, resultCard, safeToolValue, type ToolArgs } from './tool-safety.ts'

interface ToolOptions {
  databases?: Explorers
  knowledge?: KnowledgeStore
  context?: Context
  roster?: RosterStore
  leave?: LeaveStore
  skills?: SkillService
  agents?: AgentBaseService
  instructions?: InstructionService
}
const stores = { 'postgres-ui': 'postgres', 'mongodb-ui': 'mongo', 'redis-ui': 'redis', 'chromadb-ui': 'chroma' } as const
type Registered = { plugin: PluginId; definition: ToolDefinition }
const metadata = Object.entries(pluginToolDefinitions).flatMap(([plugin, definitions]) =>
  definitions.map(definition => ({ plugin: plugin as PluginId, definition })))
export const registeredTools: Registered[] = [
  ...accountFunctions.map(definition => ({ plugin: 'account-manager' as const, definition })),
  ...metadata,
]

function toolCards(name: string, result: Record<string, unknown>): ExecutiveCard[] {
  if (result.error) return []
  if (Array.isArray(result.columns) && Array.isArray(result.rows) && result.columns.every(item => typeof item === 'string')) {
    const columns = result.columns as string[]
    return [{ kind: 'table', title: name, data: { columns: columns.slice(0, 15), rows: result.rows.slice(0, 12).map(row =>
      Array.isArray(row) ? row.slice(0, 15).map(value => typeof value === 'string' ? value : JSON.stringify(value) ?? '—') : []) } }]
  }
  const list = ['tables', 'collections', 'keys', 'documents', 'records', 'hits', 'columns'].map(key => result[key]).find(Array.isArray)
  if (Array.isArray(list) && list.length && list.every(item => item && typeof item === 'object' && !Array.isArray(item)))
    return [resultCard(name, list as Record<string, unknown>[])]
  const data = result.server && typeof result.server === 'object' ? result.server : result
  return [resultCard(name, Object.entries(data).map(([key, value]) => ({ key, value })))]
}

export async function pluginTools(
  plugins: PluginService, auth: AuthService, readDataset: () => Promise<Dataset>,
  readConfig: () => Promise<AppConfig>, user: UserProfile, token: string, selected?: PluginId,
  options: ToolOptions = {},
): Promise<AccountToolSession> {
  const accounts = createAccountTools(auth, readDataset, user, token, true)
  const { databases = {}, knowledge, context, roster, leave, skills, agents, instructions } = options
  const enabled = new Set<PluginId>()
  await Promise.all([...new Set(registeredTools.map(tool => tool.plugin))].map(async id => {
    if (selected && selected !== id) return
    if (Object.hasOwn(stores, id) && !databases[stores[id as keyof typeof stores]]) return
    if (id === 'knowledge-base' && !knowledge) return
    if (id === 'roster-management' && !roster) return
    if (id === 'leave-management' && !leave) return
    if (id === 'skill-system' && !skills) return
    if (id === 'agent-system' && !agents) return
    if (id === 'instructions-system' && !instructions) return
    if (await plugins.canUse(user, id)) enabled.add(id)
  }))
  const mounted = registeredTools.filter(({ plugin, definition }) => enabled.has(plugin) &&
    (definition.name !== 'account_prepare' || isAdministrator(user.role)) &&
    (definition.name !== 'roster_prepare_change' || canProposeRoster(user.role)) && (definition.name !== 'roster_requests' || user.role !== 'employee') &&
    (definition.name !== 'leave_prepare_request' || canApplyLeave(user)) &&
    (definition.name !== 'skill_prepare' || isAdministrator(user.role)) &&
    (definition.name !== 'agent_base_prepare' || user.role === 'superadmin') &&
    (definition.name !== 'instruction_prepare' || user.role === 'superadmin'))
  // The Base Agent access profile is a restriction on top of plugin grants:
  // tool whitelist, skill whitelist and knowledge document whitelist. An
  // empty list inherits everything the role's permissions already allow.
  const baseAgent = agents ? await agents.baseFor(user.role) : null
  const accessible = baseAgent?.tools?.length
    ? mounted.filter(({ definition }) => baseAgent.tools.includes(definition.name)) : mounted
  // Skills assigned to the user's role apply on every question, regardless of
  // which plugin the question selects; the store is role-level, not tool-level.
  const skillInstructions = skills ? await skills.promptFor(user.role, baseAgent?.skills?.length ? baseAgent.skills : undefined) : ''
  // Global system instructions are the most fundamental layer: they apply to
  // every agent of every role on every question.
  const systemInstructions = instructions ? await instructions.prompt() : ''
  const session: AccountToolSession = {
    definitions: accessible.map(tool => tool.definition),
    cards: [], calls: 0,
    ...(skillInstructions ? { skillInstructions } : {}),
    ...(systemInstructions ? { systemInstructions } : {}),
    async execute(name, raw) {
      const tool = accessible.find(item => item.definition.name === name)
      if (++session.calls > 6 || typeof raw !== 'string' || raw.length > 3000 || !tool) return { error: 'Tool unavailable' }
      try {
        const current = await auth.authenticate(token)
        if (!current || current.id !== user.id || current.role !== user.role || current.revision !== user.revision || !current.active)
          return { error: 'Access denied' }
        if (!await plugins.canUse(current, tool.plugin)) return { error: 'Plugin disabled' }
        if (tool.plugin === 'account-manager') {
          const result = await accounts.execute(name, raw)
          if (accounts.cards.length) session.cards = accounts.cards
          if (accounts.draft) session.draft = accounts.draft
          return result
        }
        const args = parseToolArgs(tool.definition, raw)
        if (!args) return { error: 'Invalid tool arguments' }
        if (tool.plugin === 'system-settings') {
          const config = publicConfig(await readConfig())
          session.cards = [{ kind: 'table', title: 'Feature configuration', data: {
            columns: ['Feature', 'สถานะ'], rows: Object.entries(config).map(([key, value]) => [key, typeof value === 'boolean' ? value ? 'เปิด' : 'ปิด' : String(value)]),
          } }]
          return config
        }
        if (tool.plugin === 'time-attendance') {
          const { result, cards } = timeAttendanceTool(name, args, await readDataset(), current, context)
          if (cards.length) session.cards = [...session.cards, ...cards].slice(-6)
          return safeToolValue(result)
        }
        if (tool.plugin === 'roster-management' && roster) {
          session.rosterUsed = true
          if (name === 'roster_prepare_change' && session.rosterDraft) return { error: 'Only one draft per turn' }
          const { result, cards, draft } = await rosterTool(name, args, roster, current, context)
          if (cards.length) session.cards = [...session.cards, ...cards].slice(-6)
          if (draft) session.rosterDraft = draft
          return safeToolValue(result)
        }
        if (tool.plugin === 'leave-management' && leave) {
          session.leaveUsed = true
          if (name === 'leave_prepare_request' && session.leaveDraft) return { error: 'Only one leave draft per turn' }
          const { result, cards, draft } = await leaveTool(name, args, leave, current, context)
          if (cards.length) session.cards = [...session.cards, ...cards].slice(-6)
          if (draft) session.leaveDraft = draft
          return safeToolValue(result)
        }
        if (tool.plugin === 'skill-system' && skills) {
          session.skillUsed = true
          if (name === 'skill_prepare' && session.skillDraft) return { error: 'Only one draft per turn' }
          const { result, cards, draft } = await skillTool(name, args, skills)
          if (cards.length) session.cards = [...session.cards, ...cards].slice(-6)
          if (draft) session.skillDraft = draft
          return safeToolValue(result)
        }
        if (tool.plugin === 'agent-system' && agents) {
          session.agentsUsed = true
          if (name === 'agent_base_prepare' && session.agentDraft) return { error: 'Only one draft per turn' }
          const { result, cards, draft } = await agentBaseTool(name, args, agents)
          if (cards.length) session.cards = [...session.cards, ...cards].slice(-6)
          if (draft) session.agentDraft = draft
          return safeToolValue(result)
        }
        if (tool.plugin === 'instructions-system' && instructions) {
          session.instructionsUsed = true
          if (name === 'instruction_prepare' && session.instructionDraft) return { error: 'Only one draft per turn' }
          const { result, cards, draft } = await instructionTool(name, args, instructions)
          if (cards.length) session.cards = [...session.cards, ...cards].slice(-6)
          if (draft) session.instructionDraft = draft
          return safeToolValue(result)
        }
        let result: Record<string, unknown>
        if (tool.plugin === 'knowledge-base' && knowledge) result = await knowledgeTool(name, args, knowledge, current, baseAgent?.knowledge?.length ? baseAgent.knowledge : undefined)
        else result = await databaseTool(name, args, databases, current, knowledge)
        const safe = safeToolValue(result) as Record<string, unknown>
        if (name === 'knowledge_search' || name === 'chroma_search') {
          const hits = safe.hits
          if (Array.isArray(hits)) session.knowledge = hits.filter((item): item is KnowledgeHit => !!item && typeof item === 'object' && typeof item.title === 'string' && typeof item.filename === 'string' && typeof item.doc === 'string')
        }
        const cards = toolCards(name, safe)
        if (cards.length) session.cards = [...session.cards, ...cards].slice(-6)
        return safe
      } catch {
        // Store errors can include raw query strings, secrets and server addresses.
        return { error: 'Tool unavailable or invalid database request' }
      }
    },
  }
  return session
}

async function knowledgeTool(name: string, args: ToolArgs, knowledge: KnowledgeStore, user: UserProfile, allowed?: string[]) {
  if (name === 'knowledge_search') {
    const hits = await knowledge.search(String(args.query), user.role, Number(args.limit ?? 5))
    // The whitelist narrows role-audience results; it never widens them.
    return { hits: allowed?.length ? hits.filter(hit => allowed.includes(hit.doc)) : hits }
  }
  const docs = (await knowledge.list()).filter(doc => doc.audience.includes(user.role) && (!allowed?.length || allowed.includes(doc.id)))
  const from = Number(args.offset ?? 0)
  return { total: docs.length, documents: docs.slice(from, from + Number(args.limit ?? 10)).map(({ id, title, filename, chunks, kind }) => ({ id, title, filename, chunks, kind })) }
}
