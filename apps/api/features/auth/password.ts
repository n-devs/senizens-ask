import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

const parameters = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
let running = 0
export function validPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 15 && Buffer.byteLength(value) <= 512
}
async function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (running >= 4) throw new Error('Authentication busy')
  running++
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 64, parameters, (error, key) => error ? reject(error) : resolve(key))
    })
  } finally { running-- }
}
export async function hashPassword(password: string) {
  if (!validPassword(password)) throw new Error('Password must contain at least 15 characters')
  const salt = randomBytes(16)
  return salt.toString('hex') + ':' + (await derive(password, salt)).toString('hex')
}
export async function verifyPassword(password: string, stored?: string) {
  if (Buffer.byteLength(password) > 512) return false
  const match = /^([a-f0-9]{32}):([a-f0-9]{128})$/.exec(stored ?? '')
  const actual = await derive(password, match ? Buffer.from(match[1], 'hex') : Buffer.alloc(16))
  return timingSafeEqual(actual, match ? Buffer.from(match[2], 'hex') : Buffer.alloc(64)) && !!match
}
