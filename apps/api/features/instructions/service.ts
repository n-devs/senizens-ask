import { randomBytes } from 'node:crypto'
import { defaultInstructions, maxActiveInstructions, maxInstructionPromptCharacters, type Instruction, type InstructionInput } from '../../../../packages/contracts/instructions.ts'

export interface InstructionStore {
  list(): Promise<Instruction[]>
  create(input: InstructionInput, system: boolean): Promise<Instruction>
  update(id: string, expectedRevision: string, patch: Partial<InstructionInput> & { active?: boolean }): Promise<Instruction | null>
  remove(id: string, expectedRevision: string): Promise<boolean>
  close(): Promise<void>
}

const now = () => new Date().toISOString()
export const newInstructionId = () => randomBytes(12).toString('hex')
const byCreated = (a: Instruction, b: Instruction) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

export function createInstructionService(store: InstructionStore) {
  const catalog = () => store.list().then(list => [...list].sort(byCreated))
  const find = async (id: unknown) => typeof id === 'string' ? await catalog().then(list => list.find(item => item.id === id)) ?? null : null
  const create = async (input: InstructionInput, system = false) => await store.create(input, system)
  const save = async (id: string, revision: string, patch: Partial<InstructionInput> & { active?: boolean }) => await store.update(id, revision, patch)
  const remove = async (id: string, revision: string) => await store.remove(id, revision)
  // The global rule text injected into every agent's system prompt, in
  // registry order, bounded so a large rulebook cannot flood the prompt.
  async function prompt() {
    const items = (await catalog()).filter(item => item.active).slice(0, maxActiveInstructions)
    const parts: string[] = []
    let budget = maxInstructionPromptCharacters
    for (const item of items) {
      const line = `${item.title}: ${item.body}`
      if (line.length > budget) break
      budget -= line.length
      parts.push(line)
    }
    return parts.length ? parts.join('\n') : ''
  }
  return { catalog, find, create, save, remove, prompt, close: () => store.close() }
}
export type InstructionService = ReturnType<typeof createInstructionService>

// Seed the factory behavioral rules once; restarts never overwrite edits.
export async function ensureDefaults(service: InstructionService) {
  if (await service.catalog().then(list => list.length)) return
  for (const input of defaultInstructions) await service.create(input, true)
}

// In-memory store for tests and environments without MongoDB.
export function memoryInstructions() {
  const map = new Map<string, Instruction>()
  const store: InstructionStore = {
    async list() { return [...map.values()] },
    async create(input, system) {
      const id = newInstructionId()
      const item: Instruction = { ...input, id, active: true, system, revision: randomBytes(8).toString('hex'), createdAt: now(), updatedAt: now() }
      map.set(id, item)
      return item
    },
    async update(id, expectedRevision, patch) {
      const item = map.get(id)
      if (!item || item.revision !== expectedRevision) return null
      const next: Instruction = { ...item, ...patch, revision: randomBytes(8).toString('hex'), updatedAt: now() }
      map.set(id, next)
      return next
    },
    async remove(id, expectedRevision) {
      const item = map.get(id)
      return !!item && item.revision === expectedRevision && map.delete(id)
    },
    async close() {},
  }
  const service = createInstructionService(store)
  return { store, service, ready: ensureDefaults(service) }
}
