import { isConfigKey } from '../../../packages/contracts/config.ts'
import { connectConfig } from './storage.ts'

async function run() {
  const [action, key, raw, ...extra] = process.argv.slice(2)
  const config = connectConfig()
  if (!config) throw new Error('Set both MONGODB_URI and REDIS_URL')
  try {
    if (action === 'init' && !key) return await config.write()
    if (action === 'get' && !key) return await config.read()
    if (action === 'check' && !key) {
      const result = await config.health()
      if (!result.matches) process.exitCode = 1
      return result
    }
    if (action === 'set' && isConfigKey(key) && raw !== undefined && !extra.length) {
      const value = key === 'welcomeTitle' ? raw : raw === 'true' ? true : raw === 'false' ? false : null
      return await config.write(key, value)
    }
    throw new Error('Usage: npm run config -- init | get | check | set <key> <value>')
  } finally {
    await config.close()
  }
}

try {
  console.log(await run())
} catch (error) {
  // Do not print connection strings or driver details.
  console.error(error instanceof Error && error.constructor === Error
    ? error.message
    : 'Config command failed. Check MongoDB and Redis connections.')
  process.exitCode = 1
}
