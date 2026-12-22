import { createHash } from 'node:crypto'
import { vector } from './vector.ts'

export interface Memory {
  question: string
  reply: string
  at: number
  note?: boolean
}
interface Rows {
  documents: (string | null)[]
  metadatas: ({ owner: string } | null)[]
}
interface Matches {
  documents: Rows['documents'][]
  metadatas: Rows['metadatas'][]
  distances: number[][]
}

// Thin ChromaDB v2 REST client shared by agent memory and the knowledge base.
// Embeddings are always computed locally (see vector.ts), never by Chroma.
export function chromaClient(url: string, transport = fetch) {
  const base = new URL('/api/v2/tenants/default_tenant/databases/default_database/collections', url)
  const collections = new Map<string, Promise<string>>()
  async function call<T>(href: string, init: RequestInit, timeout: number): Promise<T> {
    const response = await transport(href, { ...init, signal: AbortSignal.timeout(timeout), redirect: 'error' })
    if (!response.ok) {
      // A deleted or recreated collection gets a new id; resolve it again next time.
      if (response.status === 404) collections.clear()
      throw new Error('Chroma HTTP ' + response.status)
    }
    return await response.json() as T
  }
  const post = <T>(path: string, body: object, timeout = 2200) => call<T>(base.href + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, timeout)
  // Resolves a collection by name (created on first use) to its id path.
  function collection(name: string, metadata?: Record<string, string>) {
    let id = collections.get(name)
    if (!id) {
      id = post<{ id: string }>('', { name, get_or_create: true, ...(metadata ? { metadata } : {}) }).then((result) => {
        if (!result.id) throw new Error('Chroma collection missing')
        return '/' + encodeURIComponent(result.id)
      })
      id.catch(() => collections.delete(name))
      collections.set(name, id)
    }
    return id
  }
  const ping = () => call<unknown>(new URL('/api/v2/heartbeat', url).href, { method: 'GET' }, 2200)
  // Looks up an existing collection without creating it.
  async function find(name: string) {
    const response = await transport(base.href + '/' + encodeURIComponent(name), {
      method: 'GET', signal: AbortSignal.timeout(2200), redirect: 'error',
    })
    if (response.status === 404) return undefined
    if (!response.ok) throw new Error('Chroma HTTP ' + response.status)
    const result = await response.json() as { id?: string }
    return result.id ? '/' + encodeURIComponent(result.id) : undefined
  }
  async function drop(name: string) {
    collections.delete(name)
    await call<unknown>(base.href + '/' + encodeURIComponent(name), { method: 'DELETE' }, 5000)
  }
  return { post, collection, find, ping, drop }
}
export type ChromaClient = ReturnType<typeof chromaClient>

function extract(owner: string, rows: Rows, distances?: number[]) {
  const result: Memory[] = []
  for (const [i, doc] of rows.documents.entries()) {
    if (!doc || rows.metadatas[i]?.owner !== owner) continue
    // Unit vectors, squared L2. Ignore near-orthogonal history.
    if (distances && !(distances[i] <= 1.7)) continue
    const record = JSON.parse(doc)
    if (typeof record?.question === 'string' && typeof record.reply === 'string' && Number.isFinite(record.at))
      result.push({
        question: record.question.slice(0, 500), reply: record.reply.slice(0, 600),
        at: record.at, note: record.note === true,
      })
  }
  return result
}

// Each personal agent keeps its memory in its own ChromaDB collection. The
// owner filter stays as a second guard in case a collection is ever shared.
export const memoryCollection = (owner: string) => 'agent-memory-' + owner.slice(0, 40)

// Before per-agent collections, every agent's memory shared this collection.
export const legacyMemoryCollection = 'senizens_chat_lexical_v1'

export function chroma(url: string, transport = fetch, client = chromaClient(url, transport)) {
  const migrated = new Set<string>()
  // Moves this owner's rows out of the shared legacy collection, once per process.
  async function migrate(owner: string, path: string) {
    const legacy = await client.find(legacyMemoryCollection)
    if (!legacy) return
    const rows = await client.post<{ ids: string[]; documents: string[]; metadatas: object[]; embeddings: number[][] }>(
      legacy + '/get', { where: { owner }, include: ['documents', 'metadatas', 'embeddings'] })
    if (!rows.ids.length) return
    await client.post(path + '/upsert', rows)
    await client.post(legacy + '/delete', { ids: rows.ids })
  }
  async function ready(owner: string) {
    const path = await client.collection(memoryCollection(owner), { kind: 'agent-memory' })
    if (!migrated.has(owner)) {
      migrated.add(owner)
      // A failed migration leaves the old rows in place; memory keeps working without them.
      await migrate(owner, path).catch(() => {})
    }
    return path
  }
  async function recall(owner: string, question: string) {
    const path = await ready(owner)
    const where = { owner }
    const include = ['documents', 'metadatas']
    const [matches, latest] = await Promise.all([
      client.post<Matches>(path + '/query', {
        query_embeddings: [vector(question)], n_results: 6, where, include: [...include, 'distances'],
      }),
      client.post<Rows>(path + '/get', { ids: [owner + ':last', owner + ':note'], where, include }),
    ])
    const related = extract(owner, {
      documents: matches.documents[0] ?? [],
      metadatas: matches.metadatas[0] ?? [],
    }, matches.distances[0] ?? [])
    const unique = new Map<string, Memory>()
    for (const memory of [...extract(owner, latest), ...related]) {
      if (!unique.has(memory.question)) unique.set(memory.question, memory)
    }
    return [...unique.values()].slice(0, 4).sort((a, b) => a.at - b.at)
  }
  async function remember(owner: string, memory: Memory) {
    const hash = createHash('sha256').update(memory.question).digest('hex')
    const doc = JSON.stringify(memory)
    const embedding = vector(memory.question)
    const ids = [owner + ':' + hash, owner + ':last']
    if (memory.note) ids.push(owner + ':note')
    await client.post((await ready(owner)) + '/upsert', {
      ids,
      metadatas: ids.map(() => ({ owner })),
      documents: ids.map(() => doc),
      embeddings: ids.map(() => embedding),
    })
  }
  async function clear(owner: string) {
    await client.post((await ready(owner)) + '/delete', { where: { owner } })
  }
  // Removes an agent's whole collection (used by probes that create throwaway agents).
  const drop = (owner: string) => client.drop(memoryCollection(owner))
  return { recall, remember, clear, drop, ping: client.ping }
}

export type MemoryStore = ReturnType<typeof chroma>
