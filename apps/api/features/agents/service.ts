import { randomBytes } from 'node:crypto'
import { roles, type Role } from '../../../../packages/contracts/auth.ts'
import { agentTemplates } from '../../../../packages/contracts/agents.ts'
import { defaultAgentAccess, type BaseAgent, type BaseAgentInput } from '../../../../packages/contracts/agent-base.ts'

export interface AgentBaseStore {
  list(): Promise<BaseAgent[]>
  create(role: Role, base: BaseAgentInput): Promise<BaseAgent>
  // Returns null when the role is unknown or the revision no longer matches,
  // so a stale form or an old agent draft can never overwrite newer work.
  update(role: Role, expectedRevision: string, base: BaseAgentInput): Promise<BaseAgent | null>
  close(): Promise<void>
}

const now = () => new Date().toISOString()
export const factoryBase = (role: Role): BaseAgentInput => ({
  persona: agentTemplates[role].persona, instructions: agentTemplates[role].instructions, focus: [...agentTemplates[role].focus],
  ...structuredClone(defaultAgentAccess[role]),
})
const sameContent = (base: BaseAgent, factory: BaseAgentInput) =>
  base.persona === factory.persona && base.instructions === factory.instructions &&
  base.focus.length === factory.focus.length && base.focus.every((item, index) => item === factory.focus[index])
const emptyAccessOf = (base: BaseAgent) => !(base.tools?.length || base.skills?.length || base.knowledge?.length)

export function createAgentBaseService(store: AgentBaseStore) {
  // One entry per role, in the canonical role order.
  const catalog = async () => {
    const found = new Map((await store.list()).map(base => [base.role, base]))
    return roles.map(role => found.get(role)).filter((base): base is BaseAgent => !!base)
  }
  const find = async (value: unknown) => await catalog().then(list => list.find(base => base.role === value)) ?? null
  // The live baseline an agent reads on every question. Returning the stored
  // value each time is what makes a Super Admin update propagate immediately.
  const baseFor = async (role: Role) => await find(role)
  const create = async (role: Role, base: BaseAgentInput) => await store.create(role, base)
  const save = async (role: Role, revision: string, base: BaseAgentInput) => await store.update(role, revision, base)
  // Restoring seeds the factory template from contracts/agents.ts again.
  const restore = async (role: Role, revision: string) => await store.update(role, revision, factoryBase(role))
  return { catalog, find, baseFor, create, save, restore, close: () => store.close() }
}
export type AgentBaseService = ReturnType<typeof createAgentBaseService>

// Seed all six role baselines once; restarts never overwrite Super Admin
// edits. A registry entry that still matches the factory text but predates
// access defaults (all lists empty) is refreshed with the factory access.
export async function ensureDefaults(service: AgentBaseService) {
  const existing = new Map((await service.catalog()).map(base => [base.role, base]))
  for (const role of roles) {
    const current = existing.get(role)
    if (!current) await service.create(role, factoryBase(role))
    else if (sameContent(current, factoryBase(role)) && emptyAccessOf(current)) await service.save(role, current.revision, factoryBase(role))
  }
}

// In-memory store for tests and environments without MongoDB.
export function memoryAgentBases() {
  const map = new Map<Role, BaseAgent>()
  const store: AgentBaseStore = {
    async list() { return [...map.values()] },
    async create(role, base) {
      const agent: BaseAgent = { role, ...base, system: true, revision: randomBytes(8).toString('hex'), updatedAt: now() }
      map.set(role, agent)
      return agent
    },
    async update(role, expectedRevision, base) {
      const agent = map.get(role)
      if (!agent || agent.revision !== expectedRevision) return null
      const next: BaseAgent = { ...agent, ...base, revision: randomBytes(8).toString('hex'), updatedAt: now() }
      map.set(role, next)
      return next
    },
    async close() {},
  }
  const service = createAgentBaseService(store)
  return { store, service, ready: ensureDefaults(service) }
}
