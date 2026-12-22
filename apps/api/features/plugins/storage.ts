import { MongoClient } from 'mongodb'
import { Redis } from 'ioredis'
import { createPluginService } from './service.ts'

export function connectPlugins(env = process.env) {
  const { MONGODB_URI, REDIS_URL } = env
  if (!MONGODB_URI || !REDIS_URL) throw new Error('Plugins require MONGODB_URI and REDIS_URL')
  const mongo = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 2500, timeoutMS: 4000 })
  const collection = mongo.db().collection<{ _id: string; value: unknown }>('plugin_config')
  const redis = new Redis(REDIS_URL, { connectTimeout: 1500, commandTimeout: 1500, maxRetriesPerRequest: 0 })
  redis.on('error', () => {})
  const cacheKey = (key: string) => 'senizens:' + mongo.db().databaseName + ':plugins:v1:' + key
  return createPluginService({
    async read(key, authoritative) {
      const cache = cacheKey(key)
      if (!authoritative) {
        try {
          const raw = await redis.get(cache)
          if (raw !== null) return JSON.parse(raw)
        } catch { /* catalog falls back to MongoDB */ }
      }
      const document = await collection.findOne({ _id: key })
      const value = document?.value ?? null
      if (!authoritative) {
        try { await redis.set(cache, JSON.stringify(value), 'EX', 60, 'NX') } catch { /* non-authoritative cache */ }
      }
      return value
    },
    async write(key, value) {
      await collection.updateOne({ _id: key }, { $set: { value } }, { upsert: true })
      try { await redis.del(cacheKey(key)) } catch { /* runtime authorization reads MongoDB directly */ }
    },
    async close() { redis.disconnect(); await mongo.close() },
  })
}
