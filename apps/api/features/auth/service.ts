import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import { attendanceSql } from '../../../../packages/attendance/postgres.ts'
import { isRole, type UserInput, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { hashPassword, validPassword, verifyPassword } from './password.ts'
import { profile, type Account } from './policy.ts'
import { superadminInput, validEmail } from './bootstrap.ts'

export const sessionSeconds = 8 * 60 * 60
export const sessionCookie = 'senizens_session'
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export const usernameOf = (value: unknown) => typeof value === 'string' && /^[a-z0-9][a-z0-9._@-]{2,79}$/i.test(value.trim()) ? value.trim().toLowerCase() : ''
export const readToken = (cookie: string) => new RegExp('(?:^|;\\s*)' + sessionCookie + '=([a-f0-9]{64})(?:;|$)').exec(cookie)?.[1] ?? ''

export interface AuthService {
  login(username: unknown, password: unknown, ip: string): Promise<{ token: string; user: UserProfile } | 'limited' | null>
  authenticate(token: string): Promise<UserProfile | null>
  logout(token: string): Promise<void>
  list(): Promise<UserProfile[]>
  save(input: UserInput, id?: string, expectedRevision?: string): Promise<UserProfile | null>
  close(): Promise<void>
}
export type BootstrapStatus = 'created' | 'exists' | 'not-configured'
export interface BootstrapAuthService extends AuthService {
  bootstrapSuperadmin(env?: NodeJS.ProcessEnv): Promise<BootstrapStatus>
}

export function validUser(input: unknown, update = false): input is UserInput {
  if (!input || typeof input !== 'object') return false
  const u = input as UserInput
  return !!usernameOf(u.username) && typeof u.name === 'string' && !!u.name.trim() && u.name.length <= 80 &&
    (u.email === undefined || validEmail(u.email)) &&
    isRole(u.role) && (u.active === undefined || typeof u.active === 'boolean') &&
    (update && u.password === undefined || validPassword(u.password)) &&
    (u.role !== 'manager' && u.role !== 'employee' || typeof u.department === 'string' && !!u.department && u.department.length <= 100) &&
    (u.role !== 'employee' || typeof u.employee === 'string' && /^T\d{3,}$/i.test(u.employee))
}

export function connectAuth(env = process.env): BootstrapAuthService {
  const { DATABASE_URL, REDIS_URL } = env
  if (!DATABASE_URL || !REDIS_URL) throw new Error('Authentication requires DATABASE_URL and REDIS_URL')
  const sql = attendanceSql(DATABASE_URL)
  const redis = new Redis(REDIS_URL, { connectTimeout: 2000, commandTimeout: 2500, maxRetriesPerRequest: 0 })
  redis.on('error', () => { /* requests fail closed without exposing connection details */ })
  const prefix = 'senizens:' + digest(new URL(DATABASE_URL).pathname).slice(0, 16) + ':auth:v1:'
  const key = (token: string) => prefix + 'session:' + digest(token)
  let schema: Promise<void> | undefined
  async function createSchema() {
    await sql.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(81724001)`
      await tx`CREATE SCHEMA IF NOT EXISTS senizens_auth`
      await tx`CREATE TABLE IF NOT EXISTS senizens_auth.users (
      _id text PRIMARY KEY, username text UNIQUE NOT NULL, name text NOT NULL,
      email text,
      role text NOT NULL CONSTRAINT users_role_v2 CHECK (role IN ('superadmin','admin','executive','hr','manager','employee')),
      department text, employee text, active boolean NOT NULL DEFAULT true,
      revision text NOT NULL, "passwordHash" text NOT NULL,
      CHECK (role NOT IN ('manager','employee') OR department IS NOT NULL),
      CHECK (role <> 'employee' OR employee IS NOT NULL)
      )`
      await tx`ALTER TABLE senizens_auth.users ADD COLUMN IF NOT EXISTS email text`
      // Upgrade existing demo databases without deleting accounts or resetting hashes.
      await tx`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='senizens_auth.users'::regclass AND conname='users_role_v2') THEN
          ALTER TABLE senizens_auth.users DROP CONSTRAINT IF EXISTS users_role_check;
          ALTER TABLE senizens_auth.users ADD CONSTRAINT users_role_v2 CHECK (role IN ('superadmin','admin','executive','hr','manager','employee'));
        END IF;
      END $$`
      await tx`CREATE UNIQUE INDEX IF NOT EXISTS users_one_superadmin ON senizens_auth.users (role) WHERE role='superadmin'`
    })
  }
  const ready = () => schema ??= createSchema().catch(error => { schema = undefined; throw error })
  async function bootstrapSuperadmin(settings = env): Promise<BootstrapStatus> {
    await ready()
    return sql.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(81724002)`
      const [root] = await tx`SELECT _id FROM senizens_auth.users WHERE role='superadmin'`
      if (root) return 'exists'
      const seed = superadminInput(settings)
      if (!seed) return 'not-configured'
      const [existing] = await tx`SELECT _id FROM senizens_auth.users WHERE username=${seed.username}`
      if (existing) throw new Error('SUPERADMIN_USERNAME belongs to an existing account; use a new unique username')
      const hash = await hashPassword(seed.password!)
      await tx`INSERT INTO senizens_auth.users (_id,username,name,email,role,active,revision,"passwordHash")
        VALUES (${randomUUID()},${seed.username},${seed.name},${seed.email!},'superadmin',true,${randomUUID()},${hash})`
      return 'created'
    })
  }
  async function rate(name: string, max: number) {
    const count = Number(await redis.eval("local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],900) end; return n", 1, prefix + 'limit:' + digest(name)))
    return count <= max
  }
  async function login(username: unknown, password: unknown, ip: string) {
    const normalized = usernameOf(username)
    if (typeof password !== 'string' || Buffer.byteLength(password) > 512) return null
    const [userAllowed, ipAllowed] = await Promise.all([rate('user:' + normalized, 8), rate('ip:' + ip, 30)])
    if (!userAllowed || !ipAllowed) return 'limited' as const
    await ready()
    const [account] = normalized ? await sql<Account[]>`SELECT * FROM senizens_auth.users WHERE username = ${normalized}` : []
    if (!await verifyPassword(password, account?.passwordHash) || !account?.active || !isRole(account.role)) return null
    const token = randomBytes(32).toString('hex')
    await redis.set(key(token), JSON.stringify({ id: account._id, revision: account.revision }), 'EX', sessionSeconds)
    return { token, user: profile(account) }
  }
  async function authenticate(token: string) {
    if (!/^[a-f0-9]{64}$/.test(token)) return null
    const raw = await redis.get(key(token))
    if (!raw) return null
    const session = JSON.parse(raw)
    if (typeof session.id !== 'string' || typeof session.revision !== 'string') return null
    await ready()
    const [account] = await sql<Account[]>`SELECT * FROM senizens_auth.users WHERE _id = ${session.id} AND revision = ${session.revision} AND active`
    return account && isRole(account.role) ? profile(account) : null
  }
  async function logout(token: string) {
    if (/^[a-f0-9]{64}$/.test(token)) await redis.del(key(token))
  }
  async function list() {
    await ready()
    return (await sql<Account[]>`SELECT * FROM senizens_auth.users ORDER BY username`).map(profile)
  }
  async function save(input: UserInput, id?: string, expectedRevision?: string) {
    if (!validUser(input, !!id)) return null
    await ready()
    const [old] = id ? await sql<Account[]>`SELECT * FROM senizens_auth.users WHERE _id = ${id}` : []
    if (id && (!old || expectedRevision !== undefined && old.revision !== expectedRevision)) return null
    // Creating a Super Admin is exclusively a bootstrap operation. Keep the
    // only root account active and preserve its role even on direct service calls.
    if (old?.role === 'superadmin' ? input.role !== 'superadmin' || input.active === false : input.role === 'superadmin') return null
    const passwordHash = input.password !== undefined ? await hashPassword(input.password) : old?.passwordHash
    if (!passwordHash) return null
    const account: Account = {
      _id: id ?? randomUUID(), username: usernameOf(input.username), name: input.name.trim(), email: input.email ?? old?.email ?? undefined, role: input.role,
      active: input.active ?? old?.active ?? true, revision: randomUUID(), passwordHash,
      ...(input.role === 'manager' || input.role === 'employee' ? { department: input.department } : {}),
      ...(input.role === 'employee' ? { employee: input.employee?.toUpperCase() } : {}),
    }
    const { _id, username, name, email, role, active, revision, department, employee } = account
    if (old) {
      const changed = await sql`UPDATE senizens_auth.users SET username=${username}, name=${name}, email=${email ?? null}, role=${role}, active=${active},
        revision=${revision}, department=${department ?? null}, employee=${employee ?? null}, "passwordHash"=${passwordHash}
        WHERE _id=${_id} AND revision=${old.revision} RETURNING _id`
      if (!changed.length) return null
    } else await sql`INSERT INTO senizens_auth.users (_id, username, name, email, role, active, revision, department, employee, "passwordHash")
      VALUES (${_id},${username},${name},${email ?? null},${role},${active},${revision},${department ?? null},${employee ?? null},${passwordHash})`
    return profile(account)
  }
  async function close() { redis.disconnect(); await sql.end() }
  return { login, authenticate, logout, list, save, close, bootstrapSuperadmin }
}
