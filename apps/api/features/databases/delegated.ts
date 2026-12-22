import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import type { KnowledgeStore } from '../knowledge/store.ts'
import type { Explorers } from './routes.ts'
import { databaseTool, scopedPgTables, scopedChromaCollections } from './agent.ts'
import { offset, pageSize } from './safety.ts'

// A delegated explorer is deliberately narrower than the Super Admin console.
// Never forward arbitrary SQL, Mongo queries, Redis keys or Chroma filters to a raw store.
export async function delegatedDatabase(name: keyof Explorers, path: string, body: Record<string, unknown> | undefined,
  stores: Explorers, user: UserProfile, knowledge?: KnowledgeStore): Promise<Record<string, unknown>> {
  const args = { ...body, limit: pageSize(body?.limit, 20, 50), offset: offset(body?.offset) }
  const action = path.replace(/\?.*$/, '').split('/')[4] ?? ''
  const call = (tool: string) => databaseTool(tool, args, stores, user, knowledge)
  if (name === 'postgres' && stores.postgres) {
    if (!action) {
      const { server, tables } = await stores.postgres.overview()
      return { server, tables: scopedPgTables(tables, user) }
    }
    if (action === 'rows') return call('postgres_query')
  }
  if (name === 'mongo') {
    if (!action) return call('mongodb_list_collections')
    if (action === 'find') return call('mongodb_find')
  }
  if (name === 'redis') {
    if (!action) return call('redis_info')
    if (action === 'scan') return call('redis_scan_keys')
    if (action === 'key') return call('redis_get_value')
  }
  if (name === 'chroma' && stores.chroma) {
    if (!action) {
      const { server, collections } = await stores.chroma.overview()
      return { server, collections: await scopedChromaCollections(collections, user, knowledge) }
    }
    if (action === 'records' && knowledge && !body?.where) {
      const result = await call('chroma_get_documents')
      if (result.error) return result
      const docs = (await knowledge.list()).filter(doc => doc.audience.includes(user.role))
      const registry = body?.collection === 'senizens_knowledge_docs_v1'
      const rows = (registry ? result.documents : result.records) as Record<string, unknown>[]
      return { records: rows.map((row, index) => ({
        id: String(row.id ?? args.offset + index), document: registry ? row.title : row.document,
        metadata: registry ? row : { title: row.title, filename: row.filename, chunk: row.chunk },
      })), total: registry ? docs.length : docs.reduce((total, doc) => total + doc.chunks, 0), offset: args.offset, limit: args.limit }
    }
  }
  return { error: 'Access denied: operation outside delegated scope' }
}
