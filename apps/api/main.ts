import { createLogger } from '@elitjs/log'
import { fileURLToPath } from 'node:url'
import { attendanceError, connectAttendance } from '../../packages/attendance/postgres.ts'
import { app } from './server.ts'
import { connectConfig } from './config/storage.ts'
import { connectAssistant } from './features/assistant/service.ts'
import { watchDevKey } from './features/assistant/dev-key.ts'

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
const loopback = ['127.0.0.1', '::1', 'localhost'].includes(host)
const dev = ['dev', 'dev:docker'].includes(process.env.npm_lifecycle_event ?? '')
const stopWatching = loopback && dev ? watchDevKey(assistant, root('.env')) : undefined
log.info('Assistant configured', { qwen: !!assistant.chat, chroma: !!assistant.memory })
const server = app(
  attendance.read,
  root('dist'),
  config?.read,
  assistant,
  loopback ? config?.health : undefined,
  root('.qwen/analysis/ot-web.md'),
)
function shutdown() {
  stopWatching?.()
  server.close(() => void Promise.all([config?.close(), attendance.close()]))
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
server.listen(port, host, () => {
  log.info('The Senizens Ask ready at http://' + host + ':' + port)
})
