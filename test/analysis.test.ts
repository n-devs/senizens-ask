import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from '../apps/api/server.ts'
import { readAnalysis } from '../apps/api/features/analysis/routes.ts'
import { datasetKey, otSummary } from '../apps/api/features/analysis/summary.ts'
import { chatStore } from '../apps/web/features/chat/store.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'
import { maxAnalysis } from '../packages/contracts/analysis.ts'

const db = loadDataset('docs')
const key = datasetKey(otSummary(db))

test('the web shows a Qwen Code analysis only for the totals it was written from', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'senizens-analysis-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'ot-web.md')
  assert.deepEqual(await readAnalysis(file, db), { status: 'none' })

  writeFileSync(file, '\uFEFFdataset: ' + key + '\r\n\r\nผู้ช่วยดูแล 12 → 252 ชั่วโมง\n<b>ข้อความ</b>\n')
  const ready = await readAnalysis(file, db)
  assert.equal(ready.status, 'ready')
  assert.equal(ready.text, 'ผู้ช่วยดูแล 12 → 252 ชั่วโมง\n<b>ข้อความ</b>')
  assert.ok(!Number.isNaN(Date.parse(ready.createdAt!)))

  // A new import changes the totals, so the saved analysis is flagged instead of hidden.
  const changed = { ...db, catalog: { ...db.catalog, months: db.catalog.months.slice(-1) } }
  assert.equal((await readAnalysis(file, changed)).status, 'stale')

  for (const content of ['ไม่มีบรรทัด dataset', 'dataset: ' + key + '\n\n   ', 'dataset: ' + key + '\n' + 'ก'.repeat(maxAnalysis + 1)]) {
    writeFileSync(file, content)
    assert.deepEqual(await readAnalysis(file, db), { status: 'invalid' })
  }
})

test('the analysis API reads the saved file and never needs a model', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'senizens-analysis-'))
  const file = join(dir, 'ot-web.md')
  writeFileSync(file, 'dataset: ' + key + '\n\nบทวิเคราะห์')
  let offline = false
  const dataset = async () => {
    if (offline) throw new Error('private database details')
    return db
  }
  const servers = [app(dataset, 'dist', undefined, {}, undefined, file), app(db, 'dist')]
  const bases: string[] = []
  for (const server of servers) {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    bases.push('http://127.0.0.1:' + address.port + '/api/analysis')
  }
  t.after(() => {
    for (const server of servers) server.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const ready = await (await fetch(bases[0])).json()
  assert.equal(ready.status, 'ready')
  assert.equal(ready.text, 'บทวิเคราะห์')
  assert.deepEqual(await (await fetch(bases[1])).json(), { status: 'none' })
  offline = true
  const failed = await fetch(bases[0])
  assert.equal(failed.status, 503)
  assert.doesNotMatch(await failed.text(), /private/)
  assert.equal((await fetch(bases[0], { method: 'POST' })).status, 415)
})

test('the /ot-web command saves to the file the server reads, from department totals only', () => {
  const command = readFileSync('.qwen/commands/ot-web.md', 'utf8')
  const main = readFileSync('apps/api/main.ts', 'utf8')
  assert.match(command, /scripts\/qwen-ot\.ts --web/)
  assert.match(command, /`\.qwen\/analysis\/ot-web\.md`/)
  assert.match(main, /root\('\.qwen\/analysis\/ot-web\.md'\)/)
  assert.match(command, /disable-model-invocation: true/)
  assert.match(readFileSync('.gitignore', 'utf8'), /^\.qwen\/analysis\/$/m)
})

test('the page loads the analysis with the chat and can refresh after a failure', async () => {
  let fail = true
  const store = chatStore(db.catalog, async () => assert.fail('No question should be sent'), async () => {
    if (fail) throw new Error('offline')
    return { status: 'ready', text: 'บทวิเคราะห์', createdAt: new Date(0).toISOString() }
  })
  await store.refreshAnalysis()
  assert.equal(store.state.value.analysis, 'error')
  fail = false
  const pending = store.refreshAnalysis()
  assert.equal(store.state.value.analysis, undefined)
  await pending
  assert.deepEqual(store.state.value.analysis, { status: 'ready', text: 'บทวิเคราะห์', createdAt: new Date(0).toISOString() })
})
