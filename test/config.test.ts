import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cachedConfig } from '../apps/api/config/cache.ts'
import { connectConfig } from '../apps/api/config/storage.ts'
import { defaults, publicConfig, isConfigKey } from '../packages/contracts/config.ts'

test('concurrent reads share a cache miss and sequential hits skip MongoDB', async () => {
  let value: string | null = null
  let loads = 0
  const read = cachedConfig({
    async get() { return value },
    async put(data, nx) {
      if (!nx || value === null) value = data
    },
  }, async () => {
    loads++
    return { ...defaults, bookmarks: false }
  }, assert.fail)
  await Promise.all(Array.from({ length: 25 }, read))
  assert.equal((await read()).bookmarks, false)
  assert.equal(loads, 1)
  value = JSON.stringify(defaults)
  assert.equal((await read()).bookmarks, true)
  assert.equal(loads, 1)
  value = null
  await read()
  assert.equal(loads, 2)
})

test('invalid cache is rebuilt, failed cache operations fall back and failed DB reads are retried', async () => {
  let value = '{"bookmarks":"false"}'
  let offline = false
  let dbDown = false
  const warnings: string[] = []
  const read = cachedConfig({
    async get() {
      if (offline) throw new Error('redis')
      return value
    },
    async put(data) {
      if (value === 'broken') throw new Error('write failed')
      value = data
    },
  }, async () => {
    if (dbDown) throw new Error('mongo')
    return defaults
  }, (message) => warnings.push(message))
  await read()
  assert.deepEqual(JSON.parse(value), defaults)
  value = 'broken'
  assert.deepEqual(await read(), defaults)
  offline = true
  dbDown = true
  await assert.rejects(read(), /mongo/)
  dbDown = false
  assert.deepEqual(await read(), defaults)
  assert.ok(warnings.length >= 4)
})

test('only valid public settings are exposed and incomplete connections fail early', () => {
  assert.deepEqual(publicConfig({ _id: 'runtime', privateKey: 'x' }, true), defaults)
  assert.throws(() => publicConfig({ ...defaults, suggestions: 'false' }))
  assert.throws(() => publicConfig({ ...defaults, welcomeTitle: '  ' }))
  assert.equal(isConfigKey('__proto__'), false)
  assert.equal(connectConfig({}), undefined)
  assert.throws(() => connectConfig({ MONGODB_URI: 'mongodb://localhost' }))
  assert.throws(() => connectConfig({ MONGODB_URI: 'x', REDIS_URL: 'x', CONFIG_TTL_SECONDS: '0' }))
})
