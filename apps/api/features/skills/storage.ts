import { MongoClient } from 'mongodb'
import { newSkillId, createSkillService, ensureDefaults, type SkillStore } from './service.ts'
import { randomBytes } from 'node:crypto'
import type { Skill } from '../../../../packages/contracts/skills.ts'

type SkillDoc = Omit<Skill, 'id'> & { _id: string }
const toSkill = ({ _id, ...skill }: SkillDoc): Skill => ({ ...skill, id: String(_id) })

export function connectSkills(env = process.env) {
  const { MONGODB_URI } = env
  if (!MONGODB_URI) throw new Error('Skill System requires MONGODB_URI')
  const mongo = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 2500, timeoutMS: 4000 })
  const collection = mongo.db().collection<SkillDoc>('agent_skills')
  const store: SkillStore = {
    async list() {
      const docs = await collection.find().limit(200).toArray()
      return docs.map(toSkill).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    },
    async create(input, system) {
      const id = newSkillId()
      const doc: SkillDoc = { _id: id, ...input, active: true, system, revision: randomBytes(8).toString('hex'), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
      await collection.insertOne(doc)
      return toSkill(doc)
    },
    async update(id, expectedRevision, patch) {
      const revision = randomBytes(8).toString('hex')
      const updated = await collection.findOneAndUpdate(
        { _id: id, revision: expectedRevision },
        { $set: { ...patch, revision, updatedAt: new Date().toISOString() } },
        { returnDocument: 'after' },
      )
      return updated ? toSkill(updated) : null
    },
    async remove(id, expectedRevision) {
      const removed = await collection.findOneAndDelete({ _id: id, revision: expectedRevision })
      return !!removed
    },
    async close() { await mongo.close() },
  }
  const service = createSkillService(store)
  return { store, service, ready: ensureDefaults(service), close: () => store.close() }
}
