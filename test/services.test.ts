import assert from 'node:assert/strict'
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { checkConfig } from '../apps/api/config/health.ts'
import { watchDevKey } from '../apps/api/features/assistant/dev-key.ts'
import { connectAssistant } from '../apps/api/features/assistant/service.ts'
import { defaults } from '../packages/contracts/config.ts'

test('health compares both stores, checks expiry and never returns settings or errors', async () => {
  const mongo = async () => ({ _id: 'runtime', privateKey: 'private', ...defaults })
  const redis = async (): Promise<[string, number]> => [JSON.stringify(defaults), 59123]
  const offline = async (): Promise<never> => { throw new Error('private connection details') }
  const ready = await checkConfig(mongo, redis)
  assert.deepEqual(ready, {
    mongodb: 'ready', redis: 'ready', ttlSeconds: 60, matches: true, aiChat: true, aiMemory: true,
  })
  const missing = await checkConfig(async () => null, redis)
  assert.equal(missing.mongodb, 'missing')
  assert.equal(missing.matches, false)
  const failed = await checkConfig(offline, redis)
  assert.equal(failed.mongodb, 'unavailable')
  assert.equal(failed.redis, 'ready')
  assert.doesNotMatch(JSON.stringify(failed), /private/)
  assert.equal((await checkConfig(mongo, offline)).redis, 'unavailable')
  assert.equal((await checkConfig(mongo, async () => [null, -2])).redis, 'empty')
  assert.equal((await checkConfig(mongo, async () => ['{}', -1])).redis, 'invalid-ttl')
  assert.equal((await checkConfig(mongo, async () => ['bad', 123])).redis, 'invalid')
  const stale = await checkConfig(async () => ({ aiChat: false }), redis)
  assert.equal(stale.matches, false)
})

test('dev updates the application key without losing memory and stops if the key is cleared', async (t) => {
  const provider = t.mock.fn(async (request: object, key: string) => {
    assert.equal(key, 'sk-ws-dummy')
    assert.equal((request as { model: string }).model, 'qwen3.6-flash')
    return { meta: {}, data: { content: 'ทดสอบสำเร็จ' } }
  })
  const dir = mkdtempSync(join(tmpdir(), 'senizens-key-'))
  const file = join(dir, '.env')
  const env = { QWEN_API_KEY: 'sk-sp-test', CHROMA_URL: 'http://localhost:8010' }
  writeFileSync(file, 'QWEN_API_KEY=sk-sp-test')
  const assistant = connectAssistant(env, provider)
  const memory = assistant.memory
  const stop = watchDevKey(assistant, file, env, provider)
  t.after(() => {
    stop?.()
    unlinkSync(file)
    rmdirSync(dir)
  })
  assert.equal(assistant.keyIssue, 'token-plan')
  assert.equal(typeof assistant.chat, 'undefined')
  async function setKey(value: string) {
    writeFileSync(file, 'QWEN_API_KEY=' + value)
    for (let i = 0; i < 40 && !!assistant.chat !== !!value; i++) await delay(100)
    assert.equal(assistant.memory, memory)
  }
  await setKey('sk-ws-dummy')
  assert.equal(assistant.chat?.status(), 'untested')
  assert.equal(provider.mock.callCount(), 0)
  assert.equal(await assistant.chat?.('ทดสอบ', null, []), 'ทดสอบสำเร็จ')
  assert.equal(assistant.chat?.status(), 'ready')
  await setKey('')
  assert.equal(assistant.keyIssue, 'missing-key')
  assert.equal(assistant.chat, undefined)
  assert.equal(provider.mock.callCount(), 1)
})
