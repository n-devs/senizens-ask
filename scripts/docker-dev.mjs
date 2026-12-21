import { constants, copyFileSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { connectConfig } from '../apps/api/config/storage.ts'
import { chroma } from '../apps/api/features/assistant/chroma.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { runImport } from './import-attendance.mjs'
import { checkMemory } from './check-memory.ts'

const local = parseEnv(readFileSync('.env.example', 'utf8'))
try {
  copyFileSync('.env.example', '.env', constants.COPYFILE_EXCL)
} catch (error) {
  if (error.code !== 'EEXIST') throw error
}
process.loadEnvFile('.env')
process.env.CHROMA_URL ??= local.CHROMA_URL
process.env.DATABASE_URL ??= local.DATABASE_URL
for (const name of ['DATABASE_URL', 'MONGODB_URI', 'REDIS_URL', 'CHROMA_URL']) {
  if (process.env[name] !== local[name]) {
    throw new Error(name + ' differs from the local Docker settings. Check .env and shell variables.')
  }
}

await runImport(true)
const config = connectConfig()
try {
  const ttl = await config.verifyCache(await config.write())
  console.log('MongoDB initialized. Redis config verified, TTL ' + ttl + 's.')
} finally {
  await config.close()
}
const memory = chroma(process.env.CHROMA_URL)
for (let attempt = 0; ; attempt++) {
  try {
    await memory.ready()
    break
  } catch (error) {
    if (attempt >= 14) throw error
    await delay(1000)
  }
}
await checkMemory(memory)
console.log('ChromaDB memory collection ready.')
await import('./dev.mjs')
