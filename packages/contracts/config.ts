export const defaults = {
  aiChat: true,
  aiMemory: true,
  editChatTitle: true,
  bookmarks: true,
  suggestions: true,
  welcomeTitle: 'อยากรู้เรื่องไหนเกี่ยวกับ OT?',
}

export type AppConfig = typeof defaults
export type ConfigKey = keyof AppConfig

export function isConfigKey(key: string): key is ConfigKey {
  return Object.hasOwn(defaults, key)
}

export function validateSetting(key: ConfigKey, value: unknown) {
  if (key === 'welcomeTitle') {
    if (typeof value === 'string' && value.trim() && value.length <= 120) return value.trim()
  } else if (typeof value === 'boolean') return value
  throw new Error('Invalid setting: ' + key)
}

// Only these public fields can reach the browser or Redis.
export function publicConfig(data: unknown, partial = false): AppConfig {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid config')
  const result = { ...defaults }
  for (const key of Object.keys(defaults) as ConfigKey[]) {
    if (partial && !Object.hasOwn(data, key)) continue
    Object.assign(result, { [key]: validateSetting(key, Reflect.get(data, key)) })
  }
  return result
}
