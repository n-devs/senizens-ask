import { createLogger } from '@elitjs/log'
import { fileURLToPath } from 'node:url'
import { attendanceError, connectAttendance } from '../../packages/attendance/postgres.ts'
import { app } from './server.ts'
import { connectConfig } from './config/storage.ts'
import { connectAssistant } from './features/assistant/service.ts'
import { watchDevKey } from './features/assistant/dev-key.ts'
import { connectAuth } from './features/auth/service.ts'
import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { connectPlugins } from './features/plugins/storage.ts'
import { closeExplorers, connectExplorers } from './features/databases/routes.ts'
import { connectRoster } from './features/roster/postgres.ts'
import { connectLeave } from './features/leave/postgres.ts'
import { connectSkills } from './features/skills/storage.ts'
import { connectAgents } from './features/agents/storage.ts'
import { connectInstructions } from './features/instructions/storage.ts'

const log = createLogger('senizens:api')
const root = (folder: string) => fileURLToPath(new URL('../../' + folder, import.meta.url))
const attendance = connectAttendance()
try {
  const { employees, records } = await attendance.read()
  log.info('PostgreSQL attendance ready', { employees: employees.size, records: records.length })
} catch (error) {
  await attendance.close()
  throw new Error(attendanceError(error))
}
const host = process.env.HOST ?? '127.0.0.1'
const port = Number(process.env.PORT ?? 3210)
const config = connectConfig()
if (!config) log.info('Using built-in config (MongoDB and Redis not configured)')
const assistant = connectAssistant()
const auth = connectAuth()
const plugins = connectPlugins()
// Read-only explorers for the database plugins (Super Admin only).
const databases = connectExplorers()
const roster = connectRoster()
const leave = connectLeave()
// Agent skill registry in MongoDB; seeds two demo skills on an empty collection.
const skills = connectSkills()
await skills.ready
// Base Agent registry (one per role); seeds the factory templates once.
const agents = connectAgents()
await agents.ready
// Global system instructions; seeds the factory behavioral rules once.
const instructions = connectInstructions()
await instructions.ready
const loopback = ['127.0.0.1', '::1', 'localhost'].includes(host)
// Containers bind 0.0.0.0 while publishing loopback-only ports, so the
// compose service opts in to the /api/health probe explicitly.
const allowHealth = loopback || process.env.HEALTH_PROBE === 'true'
const dev = ['dev', 'dev:docker'].includes(process.env.npm_lifecycle_event ?? '')
try {
  // A running dev watcher may have started before the user added bootstrap
  // settings to .env; read the local file on the next API startup.
  const file = loopback && dev ? await readFile(root('.env'), 'utf8').then(parseEnv).catch(() => ({})) : {}
  const status = await auth.bootstrapSuperadmin({ ...file, ...process.env })
  log.info('Super Admin bootstrap', { status })
} catch (error) {
  await Promise.all([config?.close(), attendance.close(), auth.close(), plugins.close(), roster.close(), leave.close(), skills.close(), agents.close(), instructions.close()])
  const message = error instanceof Error && /^(Invalid SUPERADMIN_\* bootstrap settings|SUPERADMIN_USERNAME belongs)/.test(error.message)
    ? error.message : 'Super Admin bootstrap failed. Check PostgreSQL and bootstrap configuration.'
  throw new Error(message)
}
const stopWatching = loopback && dev ? watchDevKey(assistant, root('.env')) : undefined
log.info('Assistant configured', { provider: assistant.chat?.provider ?? null,
  model: assistant.chat?.model ?? null, state: assistant.chat?.status() ?? assistant.keyIssue, chroma: !!assistant.memory })
const server = app(
  attendance.read,
  root('dist'),
  config?.read,
  assistant,
  allowHealth ? config?.health : undefined,
  root('.qwen/analysis/ot-web.md'),
  auth,
  // Explicit false wins (the container demo publishes loopback-only HTTP);
  // otherwise non-loopback hosts default to Secure cookies.
  process.env.AUTH_SECURE_COOKIE === 'false' ? false : !loopback || process.env.AUTH_SECURE_COOKIE === 'true',
  config?.write,
  plugins,
  databases,
  roster,
  leave,
  skills.service,
  agents.service,
  instructions.service,
)
function shutdown() {
  stopWatching?.()
  server.close(() => void Promise.all([config?.close(), attendance.close(), auth.close(), plugins.close(), closeExplorers(databases), roster.close(), leave.close(), skills.close(), agents.close(), instructions.close()]))
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
server.listen(port, host, () => {
  log.info('The Senizens Ask ready at http://' + host + ':' + port)
})
