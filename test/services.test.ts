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

test('dev switches AI provider and model without losing memory and stops if the key is cleared', async (t) => {
  const provider = t.mock.fn(async (url: string | URL | Request, request?: RequestInit) => {
    if (String(url) === 'https://api.z.ai/api/paas/v4/chat/completions') {
      assert.equal(new Headers(request?.headers).get('Authorization'), 'Bearer example.secret')
      assert.equal(JSON.parse(String(request?.body)).model, 'glm-5.4')
      return Response.json({ choices: [{ message: { content: JSON.stringify({ title: 'AI', summary: 'Z.ai OK' }) } }] })
    }
    assert.equal(String(url), 'https://api.openai.com/v1/responses')
    assert.equal(new Headers(request?.headers).get('Authorization'), 'Bearer sk-proj-dummy')
    const body = JSON.parse(String(request?.body))
    assert.equal(body.model, 'gpt-6.2-sol')
    assert.equal(body.reasoning.effort, 'low')
    return Response.json({ object: 'response', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ title: 'AI', summary: 'ทดสอบสำเร็จ' }) }] }] })
  })
  const dir = mkdtempSync(join(tmpdir(), 'senizens-key-'))
  const file = join(dir, '.env')
  const env = { OPENAI_API_KEY: 'sk-sp-test', CHROMA_URL: 'http://localhost:8010' }
  writeFileSync(file, 'OPENAI_API_KEY=sk-sp-test')
  const assistant = connectAssistant(env, provider)
  const memory = assistant.memory
  const stop = watchDevKey(assistant, file, env, provider)
  t.after(() => {
    stop?.()
    unlinkSync(file)
    rmdirSync(dir)
  })
  assert.equal(assistant.keyIssue, 'invalid-key')
  assert.equal(typeof assistant.chat, 'undefined')
  async function setKey(value: string) {
    writeFileSync(file, 'OPENAI_API_KEY=' + value)
    for (let i = 0; i < 40 && !!assistant.chat !== !!value; i++) await delay(100)
    assert.equal(assistant.memory, memory)
  }
  await setKey('sk-proj-dummy')
  assert.equal(assistant.chat?.status(), 'untested')
  assert.equal(provider.mock.callCount(), 0)
  assert.equal((await assistant.chat?.('ทดสอบ', null, []))?.summary, 'ทดสอบสำเร็จ')
  assert.equal(assistant.chat?.status(), 'ready')
  writeFileSync(file, 'OPENAI_API_KEY=example.secret\nOPENAI_URI=https://api.z.ai/api/paas/v4\nOPENAI_MODEL=glm-5.4')
  for (let i = 0; i < 40 && assistant.chat?.provider !== 'zai'; i++) await delay(100)
  assert.equal(assistant.chat?.provider, 'zai')
  assert.equal(assistant.memory, memory)
  assert.equal((await assistant.chat?.('test', null, []))?.summary, 'Z.ai OK')
  await setKey('')
  assert.equal(assistant.keyIssue, 'missing-key')
  assert.equal(assistant.chat, undefined)
  assert.equal(provider.mock.callCount(), 2)
})
