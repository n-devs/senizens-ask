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

export function chroma(url: string, transport = fetch) {
  const base = new URL('/api/v2/tenants/default_tenant/databases/default_database/collections', url)
  let collection: Promise<string> | undefined
  async function post<T>(path: string, body: object): Promise<T> {
    const response = await transport(base.href + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(2200),
      redirect: 'error',
    })
    if (!response.ok) {
      if (response.status === 404) collection = undefined
      throw new Error('Chroma HTTP ' + response.status)
    }
    return await response.json() as T
  }
  async function create() {
    const result = await post<{ id: string }>('', {
      name: 'senizens_chat_lexical_v1',
      get_or_create: true,
    })
    if (!result.id) throw new Error('Chroma collection missing')
    return '/' + encodeURIComponent(result.id)
  }
  function ready() {
    collection ??= create().catch((error) => {
      collection = undefined
      throw error
    })
    return collection
  }
  async function recall(owner: string, question: string) {
    const path = await ready()
    const where = { owner }
    const include = ['documents', 'metadatas']
    const [matches, latest] = await Promise.all([
      post<Matches>(path + '/query', {
        query_embeddings: [vector(question)], n_results: 6, where, include: [...include, 'distances'],
      }),
      post<Rows>(path + '/get', { ids: [owner + ':last', owner + ':note'], where, include }),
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
    await post((await ready()) + '/upsert', {
      ids,
      metadatas: ids.map(() => ({ owner })),
      documents: ids.map(() => doc),
      embeddings: ids.map(() => embedding),
    })
  }
  async function clear(owner: string) {
    await post((await ready()) + '/delete', { where: { owner } })
  }
  return { ready, recall, remember, clear }
}

export type MemoryStore = ReturnType<typeof chroma>
