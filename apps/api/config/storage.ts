import { MongoClient } from 'mongodb'
import { Redis } from 'ioredis'
import { createLogger } from '@elitjs/log'
import { defaults, publicConfig, validateSetting } from '../../../packages/contracts/config.ts'
import type { AppConfig, ConfigKey } from '../../../packages/contracts/config.ts'
import { cachedConfig } from './cache.ts'
import { checkConfig } from './health.ts'
import type { ConfigCache } from './cache.ts'

const log = createLogger('senizens:config')
type Document = Partial<AppConfig> & { _id: string }
const filter = { _id: 'runtime' }

export function connectConfig(env = process.env) {
  const { MONGODB_URI, REDIS_URL } = env
  if (!MONGODB_URI && !REDIS_URL) return undefined
  if (!MONGODB_URI || !REDIS_URL) throw new Error('Set both MONGODB_URI and REDIS_URL')
  const ttl = Number(env.CONFIG_TTL_SECONDS ?? 60)
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 86400) throw new Error('Invalid CONFIG_TTL_SECONDS')

  const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 2500, timeoutMS: 4000 })
  const db = client.db()
  const collection = db.collection<Document>('app_config')
  const key = 'senizens:' + db.databaseName + ':config:v1'
  const redis = new Redis(REDIS_URL, {
    connectTimeout: 1000,
    commandTimeout: 1500,
    maxRetriesPerRequest: 0,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5000),
  })
  let warned = false
  function warn(message: string) {
    if (!warned) log.warn(message)
    warned = true
  }
  redis.on('error', () => warn('Redis connection failed'))
  redis.on('ready', () => { warned = false })
  function checkConnection() {
    if (redis.status === 'reconnecting' || redis.status === 'end') throw new Error('Redis offline')
  }
  const cache: ConfigCache = {
    async get() {
      checkConnection()
      return redis.get(key)
    },
    async put(value, onlyIfMissing) {
      checkConnection()
      if (onlyIfMissing) await redis.set(key, value, 'EX', ttl, 'NX')
      else await redis.set(key, value, 'EX', ttl)
    },
  }
  const readDocument = () => collection.findOne(filter)
  async function load() {
    let document = await readDocument()
    // Seed the local Compose demo on first use. Never reset existing feature flags.
    if (!document && MONGODB_URI === 'mongodb://127.0.0.1:27018/senizens') {
      document = await collection.findOneAndUpdate(filter, { $setOnInsert: defaults }, {
        upsert: true, returnDocument: 'after',
      })
    }
    return publicConfig(document ?? {}, true)
  }
  const read = cachedConfig(cache, load, warn)
  async function health() {
    // Exercise normal cache filling after expiry before comparing the stores.
    await read().catch(() => undefined)
    return checkConfig(readDocument, async () => {
      checkConnection()
      return Promise.all([redis.get(key), redis.pttl(key)])
    })
  }
  async function write(name?: ConfigKey, value?: unknown) {
    const insert: Partial<AppConfig> = { ...defaults }
    if (name) delete insert[name]
    const updated = await collection.findOneAndUpdate(
      filter,
      {
        $setOnInsert: insert,
        ...(name ? { $set: { [name]: validateSetting(name, value) } } : {}),
      },
      { upsert: true, returnDocument: 'after' },
    )
    const config = publicConfig(updated, true)
    try {
      await cache.put(JSON.stringify(config), false)
    } catch {
      throw new Error('MongoDB saved, Redis refresh failed. Retry config init.')
    }
    return config
  }
  async function verifyCache(expected: AppConfig) {
    const [value, expiresIn] = await Promise.all([cache.get(), redis.pttl(key)])
    if (value !== JSON.stringify(expected) || expiresIn <= 0)
      throw new Error('Redis config or expiry did not match the MongoDB write')
    return Math.ceil(expiresIn / 1000)
  }
  async function close() {
    redis.disconnect()
    await client.close()
  }
  return { read, write, verifyCache, health, close }
}
