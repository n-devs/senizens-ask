import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { prepareDev } from './prepare-dev.ts'
import { attendanceError } from '../packages/attendance/postgres.ts'

// dev:docker already prepared and verified the services before importing this module.
if (import.meta.main) {
  try {
    await prepareDev(process.env, async () => {
      const { runImport } = await import('./import-attendance.mjs')
      await runImport(true)
    })
  } catch (error) {
    console.error('[dev]', attendanceError(error))
    process.exit(1)
  }
}

// Keep a stale file key out of the watch parent. The loopback API reads it
// from disk at each restart. Preserve a different, explicit shell override.
const fileEnv = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {}
const aiSettings = ['OPENAI_API_KEY', 'OPENAI_MODEL', 'OPENAI_URI']
const apiEnv = { ...process.env }
if (['127.0.0.1', '::1', 'localhost'].includes(apiEnv.HOST ?? '127.0.0.1') &&
    ['dev', 'dev:docker'].includes(apiEnv.npm_lifecycle_event) &&
    aiSettings.every(name => apiEnv[name] === undefined || apiEnv[name] === fileEnv[name]))
  for (const name of aiSettings) delete apiEnv[name]
const buildEnv = { ...process.env }
delete buildEnv.OPENAI_API_KEY
delete buildEnv.SUPERADMIN_PASSWORD
const children = [
  spawn(process.execPath, ['scripts/build.mjs', '--watch'], { stdio: 'inherit', env: buildEnv }),
  spawn(process.execPath, ['--watch', 'apps/api/main.ts'], { stdio: 'inherit', env: apiEnv }),
]
function stop() {
  for (const child of children) if (!child.killed) child.kill()
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop)
for (const child of children)
  child.on('exit', (code) => {
    if (code) process.exitCode = code
    stop()
  })
