import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { parseEnv } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { activeBatch, attendanceSql } from '../packages/attendance/postgres.ts'

const local = parseEnv(readFileSync(new URL('../.env.example', import.meta.url), 'utf8'))
const ports = {
  DATABASE_URL: ['postgres', 55433],
  MONGODB_URI: ['mongo', 27018],
  REDIS_URL: ['redis', 6380],
  CHROMA_URL: ['chroma', 8010],
} as const

function listening(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port })
    const finish = (up: boolean) => {
      socket.destroy()
      resolve(up)
    }
    socket.setTimeout(1500, () => finish(false))
    socket.once('error', () => finish(false))
    socket.once('connect', () => finish(true))
  })
}

function postgresBinding() {
  const result = spawnSync('docker', ['compose', 'port', 'postgres', '5432'], {
    encoding: 'utf8', windowsHide: true,
  })
  return result.status === 0 ? result.stdout.trim() : ''
}

function start(services: string[]) {
  console.log('[dev] Starting Docker Compose services:', services.join(', '))
  const result = spawnSync('docker', ['compose', 'up', '-d', '--wait', ...services], {
    stdio: 'inherit', windowsHide: true,
  })
  if (result.status !== 0)
    throw new Error('Docker Compose could not start ' + services.join(', ') + '. Check Docker Desktop and docker compose ps.')
}

async function hasBatch(url: string) {
  const sql = attendanceSql(url)
  try {
    return !!(await activeBatch(sql))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === '42P01') return false
    throw error
  } finally {
    await sql.end()
  }
}

export async function prepareDev(
  env: NodeJS.ProcessEnv,
  seed: () => Promise<void>,
  tools = { listening, start, hasBatch, postgresBinding },
) {
  env.DATABASE_URL ??= local.DATABASE_URL
  const url = env.DATABASE_URL
  if (!url || url !== local.DATABASE_URL) return
  const target = new URL(url)
  if (target.host !== '127.0.0.1:' + ports.DATABASE_URL[1] || target.pathname !== '/senizens' || target.search) return

  const missing = await Promise.all(Object.entries(ports).map(async ([key, [name, port]]) => {
    if (!env[key] || env[key] !== local[key]) return
    // An unrelated PostgreSQL server may already be listening on the configured port.
    if (name === 'postgres') return tools.postgresBinding() === target.host ? undefined : name
    if (await tools.listening(port)) return
    return name
  }))
  const services = missing.filter((name) => name !== undefined)
  const required = services.filter((name) => name === 'postgres' || name === 'mongo')
  if (required.length) tools.start(required)
  if (required.includes('postgres') && tools.postgresBinding() !== target.host)
    throw new Error('Expected the project PostgreSQL container on ' + target.host + '. Check docker compose port postgres 5432.')
  console.log('[dev] PostgreSQL Compose endpoint:', target.host)
  const optional = services.filter((name) => name === 'redis' || name === 'chroma')
  if (optional.length) {
    try {
      tools.start(optional)
    } catch {
      console.warn('[dev] Optional services unavailable:', optional.join(', '))
    }
  }

  // A published Docker port can open before Postgres accepts queries.
  for (let attempt = 0; ; attempt++) {
    try {
      if (await tools.hasBatch(url)) return
      break
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (attempt >= 4 || !['57P03', 'ECONNREFUSED', 'ECONNRESET', 'CONNECTION_CLOSED'].includes(code ?? ''))
        throw error
      await delay(500)
    }
  }
  console.log('[dev] Preparing PostgreSQL attendance tables and initial data...')
  await seed()
}
