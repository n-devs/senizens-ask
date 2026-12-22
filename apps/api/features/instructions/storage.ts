import { MongoClient } from 'mongodb'
import { randomBytes } from 'node:crypto'
import { ensureDefaults, createInstructionService, newInstructionId, type InstructionStore } from './service.ts'
import type { Instruction } from '../../../../packages/contracts/instructions.ts'

type InstructionDoc = Omit<Instruction, 'id'> & { _id: string }
const toInstruction = ({ _id, ...item }: InstructionDoc): Instruction => ({ ...item, id: String(_id) })

export function connectInstructions(env = process.env) {
  const { MONGODB_URI } = env
  if (!MONGODB_URI) throw new Error('Instructions System requires MONGODB_URI')
  const mongo = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 2500, timeoutMS: 4000 })
  const collection = mongo.db().collection<InstructionDoc>('agent_instruction')
  const store: InstructionStore = {
    async list() {
      const docs = await collection.find().limit(200).toArray()
      return docs.map(toInstruction).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    },
    async create(input, system) {
      const id = newInstructionId()
      const doc: InstructionDoc = { _id: id, ...input, active: true, system, revision: randomBytes(8).toString('hex'), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
      await collection.insertOne(doc)
      return toInstruction(doc)
    },
    async update(id, expectedRevision, patch) {
      const revision = randomBytes(8).toString('hex')
      const updated = await collection.findOneAndUpdate(
        { _id: id, revision: expectedRevision },
        { $set: { ...patch, revision, updatedAt: new Date().toISOString() } },
        { returnDocument: 'after' },
      )
      return updated ? toInstruction(updated) : null
    },
    async remove(id, expectedRevision) {
      const removed = await collection.findOneAndDelete({ _id: id, revision: expectedRevision })
      return !!removed
    },
    async close() { await mongo.close() },
  }
  const service = createInstructionService(store)
  return { store, service, ready: ensureDefaults(service), close: () => store.close() }
}
