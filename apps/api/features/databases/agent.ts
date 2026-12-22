import type { Explorers } from './routes.ts'
import type { KnowledgeStore } from '../knowledge/store.ts'
import { roles, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { defaults, publicConfig, isConfigKey } from '../../../../packages/contracts/config.ts'
import { pluginManifest } from '../../../../packages/contracts/plugins.ts'
import { checkFilter, sensitiveName } from './safety.ts'
import type { PgTable } from './postgres.ts'
import type { ToolArgs } from '../plugins/tool-safety.ts'

type Result = Record<string, unknown>
const unavailable = () => ({ error: 'Database unavailable' })
const denied = () => ({ error: 'Access denied: use the scoped application plugin or the human database UI' })
const agentPgFields = {
  imports: ['batch_id', 'imported_at'],
  active_import: ['slot', 'batch_id'],
  sources: ['batch_id', 'seq', 'label', 'count'],
} as const
const agentPgTables = new Set(Object.keys(agentPgFields))
export function scopedPgTables(tables: PgTable[], user: UserProfile) {
  if (user.role === 'superadmin') return tables
  return tables.filter(table => table.schema === 'attendance' && agentPgTables.has(table.name)).map(table => ({
    ...table, columns: table.columns.filter(column => (agentPgFields[table.name as keyof typeof agentPgFields] as readonly string[]).includes(column.name)),
  }))
}
export async function scopedChromaCollections(collections: { name: string; count: number; dimension: number | null; private?: boolean }[], user: UserProfile, knowledge?: KnowledgeStore) {
  const docs = knowledge ? (await knowledge.list()).filter(doc => doc.audience.includes(user.role)) : []
  return collections.filter(item => ['senizens_knowledge_docs_v1', 'senizens_knowledge_chunks_v1'].includes(item.name)).map(item => ({
    name: item.name, dimension: item.dimension, count: item.name.endsWith('docs_v1') ? docs.length : docs.reduce((total, doc) => total + doc.chunks, 0),
  }))
}
export const publicCacheKey = (key: string) =>
  /^senizens:[^:]+:(?:config:v1|plugins:v1:policy:[a-z-]+)$/.test(key) && !sensitiveName.test(key)
const configDocument = (value: unknown) => {
  if (!value || typeof value !== 'object') return {}
  try { return publicConfig(value, true) } catch { return {} }
}
const policyDocument = (id: unknown, value: unknown) => {
  const manifest = typeof id === 'string' && id.startsWith('policy:') ? pluginManifest(id.slice(7)) : undefined
  return manifest ? { id, roles: Array.isArray(value) ? roles.filter(role => value.includes(role)) : [] } : undefined
}

// Only allow filters on fields actually exported to the model. Filters on
// hidden fields could otherwise reveal credentials through a count oracle.
function mongoFilter(collection: string, raw: unknown) {
  const filter = checkFilter(raw)
  if (Object.entries(filter).some(([key, value]) => {
    if (key === '_id') return typeof value !== 'string' ||
      (collection === 'app_config' ? value !== 'runtime' : !value.startsWith('policy:') || !pluginManifest(value.slice(7)))
    return collection !== 'app_config' || !isConfigKey(key) || typeof value !== typeof defaults[key]
  })) throw new Error('Unsupported filter')
  return { $and: [collection === 'app_config' ? { _id: 'runtime' } : { _id: { $regex: '^policy:' } }, filter] }
}

export async function databaseTool(name: string, args: ToolArgs, databases: Explorers, user: UserProfile, knowledge?: KnowledgeStore): Promise<Result> {
  // Defense in depth: the plugin executor also rechecks the current session,
  // role, enabled state and selected plugin before entering here.
  const limit = args.limit ?? 10
  const skip = args.offset ?? 0
  if (name.startsWith('postgres_')) {
    const pg = databases.postgres
    if (!pg) return unavailable()
    if (name === 'postgres_list_tables') {
      const { server, tables } = await pg.overview()
      return { server, tables: scopedPgTables(tables, user).map(({ schema, name, rows, columns }) => ({ schema, name, estimatedRows: rows, columns: columns.length,
        queryable: schema === 'attendance' && agentPgTables.has(name) })) }
    }
    if (name === 'postgres_describe_table') {
      const { tables } = await pg.overview()
      const table = scopedPgTables(tables, user).find(table => table.schema === args.schema && table.name === args.table)
      return table ? { schema: table.schema, table: table.name, estimatedRows: table.rows, columns: table.columns,
        queryable: table.schema === 'attendance' && agentPgTables.has(table.name) } : { error: 'Table not found' }
    }
    // A read-only transaction alone does not make arbitrary functions or
    // unrestricted SQL safe for an external model. Reuse the structured browser.
    if (name === 'postgres_query') {
      if (args.schema !== 'attendance' || !agentPgTables.has(String(args.table))) return denied()
      const result = await pg.rows(args.schema, args.table, limit, skip)
      const allowed: readonly string[] = agentPgFields[String(args.table) as keyof typeof agentPgFields]
      const columns = result.columns.filter(column => allowed.includes(column))
      return { ...result, columns, rows: result.rows.map(row => columns.map(column => row[result.columns.indexOf(column)])) }
    }
  }
  if (name.startsWith('mongodb_')) {
    const mongo = databases.mongo
    if (!mongo) return unavailable()
    if (name === 'mongodb_list_collections') {
      const overview = await mongo.overview()
      return user.role === 'superadmin' ? overview : { ...overview, collections: overview.collections.filter(item => ['app_config', 'plugin_config'].includes(item.name)) }
    }
    const collection = String(args.collection)
    if (collection !== 'app_config' && collection !== 'plugin_config') return denied()
    let filter
    try { filter = mongoFilter(collection, args.filter) } catch { return { error: 'Invalid or restricted filter' } }
    if (name === 'mongodb_find' || name === 'mongodb_count') {
      const result = await mongo.documents(collection, filter, name === 'mongodb_count' ? 1 : limit, name === 'mongodb_count' ? 0 : skip)
      if (name === 'mongodb_count') return { collection, count: result.total }
      const documents = result.documents.flatMap<Record<string, unknown>>(value => {
        if (!value || typeof value !== 'object') return []
        const row = value as Record<string, unknown>
        if (collection === 'app_config') return row._id === 'runtime' ? [{ id: 'runtime', config: configDocument(row) }] : []
        const policy = policyDocument(row._id, row.value)
        return policy ? [policy] : []
      })
      return { collection, documents, total: result.total, offset: result.offset, limit: result.limit }
    }
  }
  if (name.startsWith('redis_')) {
    const redis = databases.redis
    if (!redis) return unavailable()
    if (name === 'redis_info') return redis.overview()
    if (name === 'redis_scan_keys') {
      const result = await redis.scan(args.pattern ?? 'senizens:*', args.cursor)
      return { cursor: result.cursor, keys: result.keys.filter(item => publicCacheKey(item.key)).slice(0, 50) }
    }
    const key = String(args.key)
    if (!publicCacheKey(key)) return denied()
    if (name === 'redis_get_value' || name === 'redis_get_ttl') {
      const result = await redis.value(key)
      if (name === 'redis_get_ttl') return { key, type: result.type, ttl: result.ttl, unit: 'ms' }
      const value = key.endsWith(':config:v1') ? configDocument(result.value) : policyDocument('policy:' + key.split(':').at(-1), result.value)
      return { key, type: result.type, ttl: result.ttl, value: value ?? null }
    }
  }
  if (name.startsWith('chroma_')) {
    const chroma = databases.chroma
    if (!chroma) return unavailable()
    if (name === 'chroma_list_collections') {
      const { server, collections } = await chroma.overview()
      if (user.role !== 'superadmin') return { server, collections: await scopedChromaCollections(collections, user, knowledge) }
      return { server, collections: collections.filter(item => !item.private).map(({ name, dimension, count }) => ({ name, dimension, count })),
        privateCollections: collections.filter(item => item.private).length }
    }
    if (name === 'chroma_search') {
      if (!knowledge) return unavailable()
      return { hits: await knowledge.search(String(args.query), user.role, Number(args.limit ?? 5)) }
    }
    if (name === 'chroma_get_documents') {
      if (args.collection === 'senizens_knowledge_docs_v1') {
        if (!knowledge) return unavailable()
        const list = (await knowledge.list()).filter(doc => doc.audience.includes(user.role))
        return { total: list.length, documents: list.slice(Number(skip), Number(skip) + Number(limit)).map(({ id, title, filename, kind, chunks }) => ({ id, title, filename, kind, chunks })) }
      }
      if (args.collection !== 'senizens_knowledge_chunks_v1') return denied()
      const flag = 'role_' + user.role
      const result = await chroma.records(args.collection, { [flag]: true }, limit, skip)
      const records = result.records.flatMap(row => {
        const meta = row.metadata as Record<string, unknown> | null
        return meta?.[flag] === true ? [{ document: row.document, title: meta.title, filename: meta.filename, chunk: meta.chunk }] : []
      })
      return { records, offset: result.offset, limit: result.limit }
    }
  }
  return { error: 'Unknown database tool' }
}
