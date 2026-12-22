import { createHash } from 'node:crypto'
import { roles, type Role } from '../../../../packages/contracts/auth.ts'
import type { KnowledgeDocument, KnowledgeHit } from '../../../../packages/contracts/knowledge.ts'
import { chromaClient, type ChromaClient } from '../assistant/chroma.ts'
import { vector } from '../assistant/vector.ts'

// The organization's knowledge base, kept apart from personal agent memory.
// Chunks carry one boolean flag per role so Chroma itself filters what each
// role's agent may read.
const chunkCollection = 'senizens_knowledge_chunks_v1'
const docCollection = 'senizens_knowledge_docs_v1'
const roleFlag = (role: Role) => 'role_' + role
const batch = 200

interface Rows {
  ids: string[]
  documents: (string | null)[]
  metadatas: (Record<string, unknown> | null)[]
}
interface Matches {
  documents: (string | null)[][]
  metadatas: (Record<string, unknown> | null)[][]
  distances: number[][]
}

// Re-importing a file with the same name replaces the earlier version.
export const documentId = (filename: string) =>
  createHash('sha256').update(filename.normalize('NFKC').toLowerCase()).digest('hex').slice(0, 24)

function readDocument(raw: string | null): KnowledgeDocument | undefined {
  try {
    const doc = JSON.parse(raw ?? '')
    return typeof doc?.id === 'string' && typeof doc.title === 'string' ? doc : undefined
  } catch {
    return undefined
  }
}

export function knowledgeStore(url: string, transport = fetch, client: ChromaClient = chromaClient(url, transport)) {
  const chunks = () => client.collection(chunkCollection, { kind: 'knowledge' })
  const docs = () => client.collection(docCollection, { kind: 'knowledge-registry' })

  async function remove(id: string) {
    const [chunkPath, docPath] = await Promise.all([chunks(), docs()])
    await client.post(chunkPath + '/delete', { where: { doc: id } }, 15000)
    await client.post(docPath + '/delete', { ids: [id] })
  }

  async function add(doc: KnowledgeDocument, texts: string[]) {
    await remove(doc.id)
    const path = await chunks()
    const flags = Object.fromEntries(roles.map((role) => [roleFlag(role), doc.audience.includes(role)]))
    for (let start = 0; start < texts.length; start += batch) {
      const slice = texts.slice(start, start + batch)
      await client.post(path + '/add', {
        ids: slice.map((_, i) => doc.id + ':' + (start + i)),
        documents: slice,
        embeddings: slice.map((text) => vector(doc.title + '\n' + text)),
        metadatas: slice.map((_, i) => ({
          doc: doc.id, title: doc.title, filename: doc.filename, kind: doc.kind, chunk: start + i, ...flags,
        })),
      }, 20000)
    }
    await client.post((await docs()) + '/upsert', {
      ids: [doc.id], documents: [JSON.stringify(doc)], embeddings: [vector(doc.title)], metadatas: [{ kind: doc.kind }],
    })
  }

  async function list() {
    const path = await client.find(docCollection)
    if (!path) return []
    const rows = await client.post<Rows>(path + '/get', { include: ['documents'], limit: 1000 })
    return rows.documents.map(readDocument).filter((doc): doc is KnowledgeDocument => !!doc)
      .sort((a, b) => b.importedAt - a.importedAt)
  }

  // Closest chunks this role may read. Unit vectors, squared L2: 0 is identical, 2 unrelated.
  async function search(question: string, role: Role, limit = 5): Promise<KnowledgeHit[]> {
    const path = await client.find(chunkCollection)
    if (!path) return []
    const result = await client.post<Matches>(path + '/query', {
      query_embeddings: [vector(question)], n_results: limit * 2,
      where: { [roleFlag(role)]: true }, include: ['documents', 'metadatas', 'distances'],
    })
    const hits: KnowledgeHit[] = []
    for (const [i, text] of (result.documents[0] ?? []).entries()) {
      const meta = result.metadatas[0]?.[i]
      const distance = result.distances[0]?.[i]
      if (!text || !meta || meta[roleFlag(role)] !== true || !(distance <= 1.75)) continue
      hits.push({
        doc: String(meta.doc), title: String(meta.title), filename: String(meta.filename),
        chunk: Number(meta.chunk), text: text.slice(0, 1200), score: Math.round((1 - distance / 2) * 100) / 100,
      })
    }
    return hits.slice(0, limit)
  }

  return { add, list, remove, search }
}
export type KnowledgeStore = ReturnType<typeof knowledgeStore>
