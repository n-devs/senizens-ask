import { readSync } from 'node:fs'
import { connectAuth, usernameOf } from '../apps/api/features/auth/service.ts'
import { validPassword } from '../apps/api/features/auth/password.ts'
import { isAdministrator } from '../packages/contracts/auth.ts'

function password(prompt: string) {
  if (!process.stdin.isTTY) throw new Error('Use an interactive terminal')
  process.stdout.write(prompt)
  const bytes: number[] = []
  const one = Buffer.alloc(1)
  process.stdin.setRawMode(true)
  try {
    while (readSync(process.stdin.fd, one, 0, 1, null)) {
      const n = one[0]
      if (n === 3 || n === 27) throw new Error('Cancelled')
      if (n === 13 || n === 10) return Buffer.from(bytes).toString('utf8')
      if (n === 127 || n === 8) bytes.pop()
      else if (bytes.length < 512) bytes.push(n)
    }
    throw new Error('Cancelled')
  } finally { process.stdin.setRawMode(false); process.stdout.write('\n') }
}

const auth = connectAuth()
try {
  const username = usernameOf(process.argv[2] ?? 'admin')
  if (!username) throw new Error('Invalid username')
  if ((await auth.list()).some(user => isAdministrator(user.role))) throw new Error('An administrator already exists. Use the admin UI.')
  const secret = password('Choose initial administrator password (hidden, at least 15 characters): ')
  if (!validPassword(secret) || secret !== password('Confirm password (hidden): ')) throw new Error('Passwords invalid or do not match')
  const user = await auth.save({ username, name: 'Administrator', role: 'admin', password: secret, active: true })
  if (!user) throw new Error('Could not create administrator')
  console.log('Administrator created. Sign in at http://127.0.0.1:3210/')
} catch (error) {
  console.error('[auth] Setup failed.', error instanceof Error && ['Invalid username','An administrator already exists. Use the admin UI.','Passwords invalid or do not match','Cancelled','Use an interactive terminal'].includes(error.message) ? error.message : 'Check PostgreSQL configuration and connection.')
  process.exitCode = 1
} finally { await auth.close() }
