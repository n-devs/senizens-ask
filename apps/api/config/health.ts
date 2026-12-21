import { isDeepStrictEqual } from 'node:util'
import { publicConfig } from '../../../packages/contracts/config.ts'

// Probe both stores directly. A cache hit must not hide an unavailable database.
export async function checkConfig(
  mongoRead: () => Promise<unknown>,
  redisRead: () => Promise<[string | null, number]>,
) {
  const [mongo, redis] = await Promise.allSettled([mongoRead(), redisRead()])
  let mongodb = 'unavailable'
  let cache = 'unavailable'
  let ttlSeconds: number | null = null
  let source, cached
  if (mongo.status === 'fulfilled') {
    if (mongo.value === null) mongodb = 'missing'
    else {
      try {
        source = publicConfig(mongo.value, true)
        mongodb = 'ready'
      } catch {
        mongodb = 'invalid'
      }
    }
  }
  if (redis.status === 'fulfilled') {
    const [raw, ttl] = redis.value
    if (raw === null || ttl === -2) cache = 'empty'
    else if (ttl <= 0) cache = 'invalid-ttl'
    else {
      ttlSeconds = Math.ceil(ttl / 1000)
      try {
        cached = publicConfig(JSON.parse(raw))
        cache = 'ready'
      } catch {
        cache = 'invalid'
      }
    }
  }
  const matches = !!source && !!cached && isDeepStrictEqual(source, cached)
  const flags = cached ?? source
  return { mongodb, redis: cache, ttlSeconds, matches, aiChat: flags?.aiChat, aiMemory: flags?.aiMemory }
}
