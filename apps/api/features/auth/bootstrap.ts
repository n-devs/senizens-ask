import { validPassword } from './password.ts'
import type { UserInput } from '../../../../packages/contracts/auth.ts'

export const superadminKeys = ['SUPERADMIN_EMAIL', 'SUPERADMIN_NAME', 'SUPERADMIN_USERNAME', 'SUPERADMIN_PASSWORD'] as const
export const validEmail = (value: unknown): value is string => typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)

// Parse only on first initialization. Never print values or copy the password
// into a profile, cache, model prompt or configuration response.
export function superadminInput(env: NodeJS.ProcessEnv): UserInput | undefined {
  if (!superadminKeys.some(key => !!env[key]?.trim())) return undefined
  const username = env.SUPERADMIN_USERNAME?.trim().toLowerCase()
  const name = env.SUPERADMIN_NAME?.trim()
  const email = env.SUPERADMIN_EMAIL?.trim()
  const password = env.SUPERADMIN_PASSWORD
  if (!username || !/^[a-z0-9][a-z0-9._@-]{2,79}$/.test(username) || !name || name.length > 80 ||
      !validEmail(email) || !validPassword(password))
    throw new Error('Invalid SUPERADMIN_* bootstrap settings (username, name, email and password of at least 15 characters are required)')
  return { username, name, email, password, role: 'superadmin', active: true }
}
