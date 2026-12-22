import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatStore, chatTitle } from '../apps/web/features/chat/store.ts'
import { answer } from '../apps/api/features/ask/answer.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'
import { prompts } from '../packages/contracts/ask.ts'
import { defaults } from '../packages/contracts/config.ts'

const db = loadDataset('docs')

test('an AI enabled chat waits for the user instead of showing a local preview', () => {
  let calls = 0
  const store = chatStore({ ...db.catalog, config: defaults }, async (request) => {
    calls++
    return answer(db, request)
  }, async () => ({ status: 'none' }))
  store.init()
  assert.equal(calls, 0)
  assert.equal(store.state.value.current.turns.length, 0)
})

test('disabled chat controls cannot mutate the conversation', async () => {
  const config = { ...defaults, editChatTitle: false, bookmarks: false }
  const store = chatStore({ ...db.catalog, config }, async (request) => answer(db, request))
  await store.send(prompts.compare)
  store.rename('new title')
  store.bookmark()
  assert.equal(chatTitle(store.state.value.current), prompts.compare)
  assert.equal(store.state.value.current.saved, false)
})

test('chat titles default to the first question and stay with the renamed chat', async () => {
  const store = chatStore(db.catalog, async (request) => answer(db, request))
  store.start()
  const current = () => store.state.value.current
  const id = current().id
  assert.equal(chatTitle(current()), 'บทสนทนาใหม่')
  await store.send(prompts.overview)
  assert.equal(chatTitle(current()), prompts.overview)
  store.rename('  สรุป OT  ')
  store.rename('   ')
  store.bookmark()
  await store.send(prompts.days)
  store.start()
  store.rename('อีกแชต')
  await store.send(prompts.compare)
  assert.equal(chatTitle(current()), 'อีกแชต')
  store.open(id)
  assert.equal(chatTitle(current()), 'สรุป OT')
  assert.equal(current().turns[0].question, prompts.overview)
  assert.equal(current().saved, true)
})

test('Elit chat state keeps scope across follow-ups and isolates new conversations', async () => {
  const store = chatStore(db.catalog, async (request) => answer(db, request))
  const get = () => store.state.value.current
  const firstId = get().id
  await store.send(prompts.overview)
  await store.send(prompts.days)
  assert.equal(get().turns.length, 2)
  assert.equal(get().context.department, 'ผู้ช่วยดูแล')
  assert.match(get().turns[1].answer.summary, /22 ชั่วโมง/)
  store.bookmark()
  store.start()
  assert.notEqual(get().id, firstId)
  assert.equal(get().context.department, undefined)
  assert.equal(get().turns.length, 0)
  store.open(firstId)
  assert.equal(get().saved, true)
  assert.equal(get().turns.length, 2)
  store.resetContext()
  assert.deepEqual(get().context, { month: '2026-11' })
})

test('failed submissions are retryable and double submits are ignored', async () => {
  let calls = 0
  const store = chatStore(db.catalog, async (request) => {
    if (++calls === 1) throw new Error('offline')
    return answer(db, request)
  })
  await store.send(prompts.compare)
  assert.equal(store.state.value.error, prompts.compare)
  assert.equal(store.state.value.current.turns.length, 0)
  await Promise.all([store.send(prompts.compare), store.send(prompts.people)])
  assert.equal(calls, 2)
  assert.equal(store.state.value.error, undefined)
  assert.equal(store.state.value.current.turns.length, 1)
})
