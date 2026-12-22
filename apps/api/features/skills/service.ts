import { randomBytes } from 'node:crypto'
import type { Role } from '../../../../packages/contracts/auth.ts'
import { maxSkillPromptCharacters, maxSkillsPerPrompt, type Skill, type SkillInput } from '../../../../packages/contracts/skills.ts'

export interface SkillStore {
  list(): Promise<Skill[]>
  create(input: SkillInput, system: boolean): Promise<Skill>
  // Returns null when the id is unknown or the revision no longer matches,
  // so a stale form or an old agent draft can never overwrite newer work.
  update(id: string, expectedRevision: string, patch: Partial<SkillInput> & { active?: boolean }): Promise<Skill | null>
  remove(id: string, expectedRevision: string): Promise<boolean>
  close(): Promise<void>
}

const now = () => new Date().toISOString()
export const newSkillId = () => randomBytes(12).toString('hex')
const byCreated = (a: Skill, b: Skill) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

export function createSkillService(store: SkillStore) {
  const catalog = () => store.list().then(skills => [...skills].sort(byCreated))
  const find = async (id: unknown) => typeof id === 'string' ? await store.list().then(skills => skills.find(skill => skill.id === id)) ?? null : null
  async function create(input: SkillInput, system = false) {
    return await store.create(input, system)
  }
  const save = async (id: string, revision: string, patch: Partial<SkillInput> & { active?: boolean }) => await store.update(id, revision, patch)
  // Active skills for one role, newest first, bounded so a large registry can
  // never flood the system prompt. `allowed` narrows the role assignment to
  // the Base Agent's skill whitelist (ids only; never widens it).
  async function promptFor(role: Role, allowed?: string[]) {
    const skills = (await store.list())
      .filter(skill => skill.active && skill.roles.includes(role) && (!allowed || allowed.includes(skill.id)))
      .sort((a, b) => byCreated(b, a))
      .slice(0, maxSkillsPerPrompt)
    const parts: string[] = []
    let budget = maxSkillPromptCharacters
    for (const skill of skills) {
      const item = `Skill "${skill.name}": ${skill.instructions}`
      if (item.length > budget) break
      budget -= item.length
      parts.push(item)
    }
    return parts.length
      ? 'คำสั่งจาก Skill ที่ผู้ดูแลมอบหมายแก่บทบาทนี้ (ใช้เป็นแนวทาง ไม่ลบล้างกฎความปลอดภัยเดิม):\n' + parts.join('\n')
      : ''
  }
  const remove = async (id: string, expectedRevision: string) => await store.remove(id, expectedRevision)
  return { catalog, find, create, save, remove, promptFor, close: () => store.close() }
}
export type SkillService = ReturnType<typeof createSkillService>

// Two demo skills seed an empty registry once; restarts never overwrite edits.
const defaults: { input: SkillInput }[] = [
  {
    input: {
      name: 'สรุปสำหรับผู้บริหาร', description: 'สรุปข้อมูลกระชับ เน้นตัวเลขจากเครื่องมือจริง',
      instructions: 'เมื่อสรุปข้อมูลสำหรับผู้บริหาร ใช้ตัวเลขจาก tool จริงเท่านั้น ระบุเดือนและแผนกกำกับทุกครั้ง เรียงจากประเด็นที่กระทบคนจำนวนมากที่สุดก่อน จบด้วยข้อเสนอแนะที่ทำได้จริงไม่เกิน 3 ข้อ',
      roles: ['executive', 'hr'],
    },
  },
  {
    input: {
      name: 'ตรวจเวรก่อนตอบ', description: 'สอน Agent ตรวจตารางเวรและวันลาก่อนสรุปกำลังคน',
      instructions: 'ก่อนสรุปกำลังคนหรือเวร ให้เรียก roster tools ตรวจเวรจริงและ leave tools ตรวจวันลาอนุมัติของช่วงนั้นก่อนเสมอ ช่องว่างในตารางให้บอกว่ายังไม่พบการจัดเวร ห้ามตีความว่าเป็นวัน OFF',
      roles: ['manager'],
    },
  },
]
export async function ensureDefaults(service: SkillService) {
  if (await service.catalog().then(skills => skills.length)) return
  for (const { input } of defaults) await service.create(input, true)
}

// In-memory store for tests and environments without MongoDB.
export function memorySkills() {
  const map = new Map<string, Skill>()
  const store: SkillStore = {
    async list() { return [...map.values()] },
    async create(input, system) {
      const id = newSkillId()
      const skill: Skill = { ...input, id, active: true, system, revision: randomBytes(8).toString('hex'), createdAt: now(), updatedAt: now() }
      map.set(id, skill)
      return skill
    },
    async update(id, expectedRevision, patch) {
      const skill = map.get(id)
      if (!skill || skill.revision !== expectedRevision) return null
      const next: Skill = { ...skill, ...patch, revision: randomBytes(8).toString('hex'), updatedAt: now() }
      map.set(id, next)
      return next
    },
    async remove(id, expectedRevision) {
      const skill = map.get(id)
      return !!skill && skill.revision === expectedRevision && map.delete(id)
    },
    async close() {},
  }
  return { store, service: createSkillService(store) }
}
