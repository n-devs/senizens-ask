import { BSON, MongoClient } from 'mongodb'
import { Redis } from 'ioredis'
import { cell, checkFilter, ExplorerInputError, masked, offset, pageSize, redact, sensitiveName } from './safety.ts'
import { legacyMemoryCollection } from '../assistant/chroma.ts'

// MongoDB: list collections and find documents with a JSON filter (read only).
export function mongoExplorer(uri: string) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 2500, timeoutMS: 6000 })
  const db = client.db()
  const names = async () => (await db.listCollections({}, { nameOnly: true }).toArray()).map((item) => item.name).sort()
  async function overview() {
    const [info, list] = await Promise.all([db.admin().serverInfo(), names()])
    const collections = await Promise.all(list.map(async (name) => ({ name, count: await db.collection(name).estimatedDocumentCount() })))
    return { server: { version: String(info.version), database: db.databaseName }, collections }
  }
  async function documents(collection: unknown, filterText: unknown, limit: unknown, skip: unknown) {
    if (typeof collection !== 'string' || !(await names()).includes(collection)) throw new ExplorerInputError('ไม่พบ collection')
    const filter = checkFilter(filterText)
    const size = pageSize(limit, 20, 100)
    const from = offset(skip)
    const target = db.collection(collection)
    const [rows, total] = await Promise.all([
      target.find(filter).sort({ _id: 1 }).skip(from).limit(size).maxTimeMS(4000).toArray(),
      target.countDocuments(filter, { maxTimeMS: 4000 }),
    ])
    // Extended JSON keeps ObjectId and dates readable as plain JSON.
    return { documents: rows.map((row) => redact(BSON.EJSON.serialize(row, { relaxed: true }))), total, offset: from, limit: size }
  }
  return { overview, documents, close: () => client.close() }
}

// Redis: SCAN keys and read one value at a time with size caps (read only).
export function redisExplorer(url: string) {
  const redis = new Redis(url, { lazyConnect: true, connectTimeout: 2000, commandTimeout: 3000, maxRetriesPerRequest: 0 })
  redis.on('error', () => { /* requests fail with a generic message */ })
  const ready = async () => { if (redis.status === 'wait') await redis.connect() }
  async function overview() {
    await ready()
    const info = await redis.info()
    const field = (name: string) => new RegExp('^' + name + ':(.*)$', 'm').exec(info)?.[1]?.trim()
    return {
      server: { version: field('redis_version'), memory: field('used_memory_human'), keys: await redis.dbsize(), uptimeDays: field('uptime_in_days') },
    }
  }
  async function scan(pattern: unknown, cursorText: unknown) {
    await ready()
    const match = typeof pattern === 'string' && pattern.trim() ? pattern.trim().slice(0, 200) : '*'
    let cursor = typeof cursorText === 'string' && /^\d+$/.test(cursorText) ? cursorText : '0'
    const found: string[] = []
    // Bounded: a few SCAN rounds per request, continued with the returned cursor.
    for (let round = 0; round < 10 && found.length < 100; round++) {
      const [next, batch] = await redis.scan(cursor, 'MATCH', match, 'COUNT', 200)
      found.push(...batch)
      cursor = next
      if (cursor === '0') break
    }
    const pipeline = redis.pipeline()
    for (const key of found) pipeline.type(key).pttl(key)
    const results = (await pipeline.exec()) ?? []
    const keys = found.map((key, i) => ({
      key, type: String(results[i * 2]?.[1] ?? 'none'), ttl: Number(results[i * 2 + 1]?.[1] ?? -2),
    })).sort((a, b) => a.key.localeCompare(b.key))
    return { keys, cursor }
  }
  async function value(key: unknown) {
    await ready()
    if (typeof key !== 'string' || !key || key.length > 1024) throw new ExplorerInputError('Key ไม่ถูกต้อง')
    const [type, ttl] = await Promise.all([redis.type(key), redis.pttl(key)])
    if (type === 'none') throw new ExplorerInputError('ไม่พบ key นี้ (อาจหมดอายุแล้ว)')
    // Session and credential values are never shown, only their shape.
    if (sensitiveName.test(key)) return { key, type, ttl, value: masked, masked: true }
    const limit = 200
    const data: unknown = type === 'string' ? await redis.getrange(key, 0, 65535)
      : type === 'hash' ? Object.fromEntries((await redis.hscan(key, '0', 'COUNT', limit))[1].reduce<[string, string][]>(
        (pairs, item, i, all) => i % 2 ? pairs : [...pairs, [item, all[i + 1]]], []))
      : type === 'list' ? await redis.lrange(key, 0, limit - 1)
      : type === 'set' ? (await redis.sscan(key, '0', 'COUNT', limit))[1]
      : type === 'zset' ? await redis.zrange(key, 0, limit - 1, 'WITHSCORES')
      : type === 'stream' ? await redis.xrange(key, '-', '+', 'COUNT', 50)
      : '(ชนิดข้อมูลนี้ยังไม่รองรับการแสดงผล)'
    const length = type === 'string' ? await redis.strlen(key) : type === 'hash' ? await redis.hlen(key)
      : type === 'list' ? await redis.llen(key) : type === 'set' ? await redis.scard(key)
      : type === 'zset' ? await redis.zcard(key) : type === 'stream' ? await redis.xlen(key) : 0
    // JSON strings are parsed so nested secrets can be masked and shown readably.
    let shown: unknown = data
    if (typeof data === 'string') { try { shown = JSON.parse(data) } catch { /* plain text */ } }
    return { key, type, ttl, length, value: cell(redact(shown)), masked: false }
  }
  return { overview, scan, value, close: async () => { redis.disconnect() } }
}

// ChromaDB: collections and records without embeddings (read only).
// Personal agent memory stays private: its documents are masked.
export const privateCollection = (name: string) => name.startsWith('agent-memory-') || name === legacyMemoryCollection

export function chromaExplorer(url: string, transport = fetch) {
  const base = new URL('/api/v2/tenants/default_tenant/databases/default_database/collections', url)
  async function call<T>(href: string, body?: object): Promise<T> {
    const response = await transport(href, {
      method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(5000), redirect: 'error',
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    if (!response.ok) throw new Error('Chroma HTTP ' + response.status)
    return await response.json() as T
  }
  type Collection = { id: string; name: string; metadata: Record<string, unknown> | null; dimension?: number | null }
  const list = () => call<Collection[]>(base.href + '?limit=1000')
  async function overview() {
    const [version, collections] = await Promise.all([call<string>(new URL('/api/v2/version', url).href), list()])
    return {
      server: { version },
      collections: await Promise.all(collections.map(async (item) => ({
        name: item.name, metadata: item.metadata ?? {}, dimension: item.dimension ?? null, private: privateCollection(item.name),
        count: await call<number>(base.href + '/' + item.id + '/count'),
      }))).then((rows) => rows.sort((a, b) => a.name.localeCompare(b.name))),
    }
  }
  async function records(name: unknown, whereText: unknown, limit: unknown, skip: unknown) {
    const collection = (await list()).find((item) => item.name === name)
    if (!collection) throw new ExplorerInputError('ไม่พบ collection')
    const where = checkFilter(whereText)
    const size = pageSize(limit, 20, 100)
    const from = offset(skip)
    const path = base.href + '/' + collection.id
    const [rows, total] = await Promise.all([
      call<{ ids: string[]; documents: (string | null)[]; metadatas: (Record<string, unknown> | null)[] }>(path + '/get', {
        limit: size, offset: from, include: ['documents', 'metadatas'], ...(Object.keys(where).length ? { where } : {}),
      }),
      call<number>(path + '/count'),
    ])
    const hidden = privateCollection(collection.name)
    return {
      records: rows.ids.map((id, i) => ({
        id, document: hidden ? '•••• ความจำส่วนตัวของ Agent (ปิดบัง)' : cell(rows.documents[i]),
        metadata: redact(rows.metadatas[i] ?? {}),
      })),
      total, offset: from, limit: size, private: hidden,
    }
  }
  return { overview, records, close: async () => {} }
}

export type MongoExplorer = ReturnType<typeof mongoExplorer>
export type RedisExplorer = ReturnType<typeof redisExplorer>
export type ChromaExplorer = ReturnType<typeof chromaExplorer>
