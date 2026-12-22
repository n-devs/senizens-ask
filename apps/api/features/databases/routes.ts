import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { createLogger } from '@elitjs/log'
import { actor } from '../auth/routes.ts'
import { delegatedDatabase } from './delegated.ts'
import type { KnowledgeStore } from '../knowledge/store.ts'
import { ExplorerInputError } from './safety.ts'
import { isPostgresError, postgresExplorer, type PostgresExplorer } from './postgres.ts'
import { chromaExplorer, mongoExplorer, redisExplorer, type ChromaExplorer, type MongoExplorer, type RedisExplorer } from './stores.ts'

const log = createLogger('senizens:databases')

export interface Explorers {
  postgres?: PostgresExplorer
  mongo?: MongoExplorer
  redis?: RedisExplorer
  chroma?: ChromaExplorer
}

// Separate small clients, created only for stores that are configured.
export function connectExplorers(env = process.env): Explorers {
  return {
    postgres: env.DATABASE_URL ? postgresExplorer(env.DATABASE_URL) : undefined,
    mongo: env.MONGODB_URI ? mongoExplorer(env.MONGODB_URI) : undefined,
    redis: env.REDIS_URL ? redisExplorer(env.REDIS_URL) : undefined,
    chroma: env.CHROMA_URL ? chromaExplorer(env.CHROMA_URL) : undefined,
  }
}
export const closeExplorers = (explorers: Explorers) =>
  Promise.all(Object.values(explorers).map((explorer) => explorer?.close().catch(() => {})))

// The plugin grant is enforced by authorizeRequest; only Super Admin uses raw explorers.
export function registerDatabases(router: ServerRouter, explorers: Explorers, knowledge?: KnowledgeStore) {
  function handle<K extends keyof Explorers>(name: K, run: (explorer: NonNullable<Explorers[K]>, ctx: ServerRouteContext) => Promise<unknown>) {
    return async (ctx: ServerRouteContext) => {
      const explorer = explorers[name]
      if (!explorer) { ctx.res.json({ error: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อฐานข้อมูลนี้' }, 503); return }
      try {
        const user = actor(ctx)
        if (!user) { ctx.res.json({ error: 'Access denied' }, 403); return }
        if (user.role !== 'superadmin') {
          const result = await delegatedDatabase(name, ctx.req.url ?? '', ctx.body, explorers, user, knowledge)
          ctx.res.json(result, result.error ? 403 : 200)
          return
        }
        ctx.res.json(await run(explorer as NonNullable<Explorers[K]>, ctx))
      } catch (error) {
        if (actor(ctx)?.role !== 'superadmin') { ctx.res.json({ error: 'คำขออยู่นอกขอบเขตหรือฐานข้อมูลไม่พร้อม' }, 400); return }
        // Query mistakes are shown to the Super Admin; connection details never are.
        if (error instanceof ExplorerInputError) { ctx.res.json({ error: error.message }, 400); return }
        if (isPostgresError(error)) {
          const message = error.code === '42501' ? 'ไม่มีสิทธิ์อ่านข้อมูลนี้ (คอลัมน์ที่ปิดบังหรือคำสั่งที่ไม่อนุญาต)'
            : error.code === '57014' ? 'คำสั่งใช้เวลาเกิน 5 วินาที' : error.message
          ctx.res.json({ error: message.slice(0, 300), code: error.code }, 400); return
        }
        if (error instanceof Error && /MongoServerError/.test(error.name)) { ctx.res.json({ error: error.message.slice(0, 300) }, 400); return }
        log.warn('Database explorer request failed', { store: name })
        ctx.res.json({ error: 'เชื่อมต่อฐานข้อมูลไม่สำเร็จ' }, 503)
      }
    }
  }
  router.get('/api/db/postgres', handle('postgres', (pg) => pg.overview()))
  router.post('/api/db/postgres/rows', handle('postgres', (pg, { body }) => pg.rows(body?.schema, body?.table, body?.limit, body?.offset)))
  router.post('/api/db/postgres/query', handle('postgres', (pg, { body }) => pg.query(body?.sql)))
  router.get('/api/db/mongo', handle('mongo', (mongo) => mongo.overview()))
  router.post('/api/db/mongo/find', handle('mongo', (mongo, { body }) =>
    mongo.documents(body?.collection, body?.filter, body?.limit, body?.offset)))
  router.get('/api/db/redis', handle('redis', (redis) => redis.overview()))
  router.post('/api/db/redis/scan', handle('redis', (redis, { body }) => redis.scan(body?.pattern, body?.cursor)))
  router.post('/api/db/redis/key', handle('redis', (redis, { body }) => redis.value(body?.key)))
  router.get('/api/db/chroma', handle('chroma', (chroma) => chroma.overview()))
  router.post('/api/db/chroma/records', handle('chroma', (chroma, { body }) =>
    chroma.records(body?.collection, body?.where, body?.limit, body?.offset)))
}
