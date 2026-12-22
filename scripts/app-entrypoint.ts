// Container entrypoint: prepare the backing stores once, then hand over to
// the API server. Compose (or docker run) supplies every connection setting
// through the environment, so no .env file is read here.
import { setTimeout as delay } from 'node:timers/promises'
import { runImport } from './import-attendance.mjs'
import { connectConfig } from '../apps/api/config/storage.ts'
import { chroma } from '../apps/api/features/assistant/chroma.ts'
import { checkMemory } from './check-memory.ts'

const missing = ['DATABASE_URL', 'MONGODB_URI', 'REDIS_URL', 'CHROMA_URL'].filter(name => !process.env[name])
if (missing.length) throw new Error('The app container requires ' + missing.join(', ') + ' in the environment')

console.log('Attendance import (only when the database is empty)...')
await runImport(true)
await initConfig()

// Mirrors the dev bootstrap: seed app_config in MongoDB and warm the Redis
// cache so /api/health reports ready on the first probe.
async function initConfig() {
  const config = connectConfig()
  try {
    const ttl = await config.verifyCache(await config.write())
    console.log('MongoDB initialized. Redis config verified, TTL ' + ttl + 's.')
  } finally {
    await config.close()
  }
}

await chromaReady(process.env.CHROMA_URL)
console.log('Starting the API...')

await import('../apps/api/main.ts')

// The Chroma container may still be warming up, so poll its heartbeat before
// creating the demo memory collection.
async function chromaReady(url: string) {
  const memory = chroma(url)
  for (let wait = 1; ; wait++) {
    try {
      await memory.ping()
      break
    } catch (error) {
      if (wait > 14) throw error
      await delay(1000)
    }
  }
  await checkMemory(memory)
  console.log('ChromaDB memory collection ready.')
}
