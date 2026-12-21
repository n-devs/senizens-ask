import { publicConfig } from '../../../packages/contracts/config.ts'
import type { AppConfig } from '../../../packages/contracts/config.ts'

export interface ConfigCache {
  get(): Promise<string | null>
  put(value: string, onlyIfMissing: boolean): Promise<void>
}

export function cachedConfig(
  cache: ConfigCache,
  load: () => Promise<AppConfig>,
  warn: (message: string) => void,
) {
  let pending: Promise<AppConfig> | undefined
  async function read() {
    let raw: string | null
    try {
      raw = await cache.get()
    } catch {
      warn('Redis unavailable, reading config from MongoDB')
      return load()
    }
    if (raw !== null) {
      try {
        return publicConfig(JSON.parse(raw))
      } catch {
        warn('Invalid Redis config, rebuilding from MongoDB')
      }
    }
    const config = await load()
    try {
      // A concurrent settings update takes precedence over a stale cache miss.
      await cache.put(JSON.stringify(config), raw === null)
    } catch {
      warn('Redis config refresh failed')
    }
    return config
  }
  return () => {
    pending ??= read().finally(() => { pending = undefined })
    return pending
  }
}
