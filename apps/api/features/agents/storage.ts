import { MongoClient } from 'mongodb'
import { randomBytes } from 'node:crypto'
import { ensureDefaults, createAgentBaseService, type AgentBaseStore } from './service.ts'
import type { BaseAgent } from '../../../../packages/contracts/agent-base.ts'
import type { Role } from '../../../../packages/contracts/auth.ts'

type BaseDoc = Omit<BaseAgent, 'role'> & { _id: string }
const toBase = ({ _id, ...base }: BaseDoc): BaseAgent => ({ ...base, role: String(_id) as Role })

export function connectAgents(env = process.env) {
  const { MONGODB_URI } = env
  if (!MONGODB_URI) throw new Error('Agent System requires MONGODB_URI')
  const mongo = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 2500, timeoutMS: 4000 })
  const collection = mongo.db().collection<BaseDoc>('agent_base')
  const store: AgentBaseStore = {
    async list() {
      const docs = await collection.find().limit(50).toArray()
      return docs.map(toBase)
    },
    async create(role, base) {
      const doc: BaseDoc = { _id: role, ...base, system: true, revision: randomBytes(8).toString('hex'), updatedAt: new Date().toISOString() }
      await collection.insertOne(doc)
      return toBase(doc)
    },
    async update(role, expectedRevision, base) {
      const revision = randomBytes(8).toString('hex')
      const updated = await collection.findOneAndUpdate(
        { _id: role, revision: expectedRevision },
        { $set: { ...base, revision, updatedAt: new Date().toISOString() } },
        { returnDocument: 'after' },
      )
      return updated ? toBase(updated) : null
    },
    async close() { await mongo.close() },
  }
  const service = createAgentBaseService(store)
  return { store, service, ready: ensureDefaults(service), close: () => store.close() }
}
