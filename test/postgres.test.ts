import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readWorkbooks } from '../packages/attendance/workbooks.ts'
import { buildDataset } from '../packages/attendance/rows.ts'
import { batchId, verifyRows } from '../packages/attendance/import.ts'
import { attendanceSql, datasetReader } from '../packages/attendance/postgres.ts'
import { answer } from '../apps/api/features/ask/answer.ts'
import { prompts } from '../packages/contracts/ask.ts'

const rows = readWorkbooks('docs')

test('Postgres binds all Excel scan times without shifting the day or losing seconds', async (t) => {
  const sql = attendanceSql('postgres://localhost/test')
  t.after(() => sql.end())
  const serialize = sql.options.serializers[1114]
  for (const { scanned_at } of rows.punches) assert.equal(serialize(scanned_at), scanned_at)
  assert.equal(sql.options.serializers[1184]('2026-10-01T06:42:00+07:00'), '2026-09-30T23:42:00.000Z')
})

test('import verifies each stored field without logging employee data', () => {
  const stored = JSON.parse(JSON.stringify(rows))
  verifyRows(rows, stored)
  stored.punches[500].scanned_at += 'Z'
  assert.throws(() => verifyRows(rows, stored), /punches row 501 column scanned_at\. No changes committed/)
  stored.employees[0].full_name = 'private'
  assert.throws(() => verifyRows(rows, stored), /employees row 1 column full_name\. No changes committed\.$/)
  stored.sources.pop()
  assert.throws(() => verifyRows(rows, stored), /sources .*expected 3 rows, got 2/)
})

test('imports keep raw scans, leave versions and source details outside the public dataset', () => {
  assert.equal(rows.employees.length, 27)
  assert.equal(rows.roster.length, 1647)
  assert.equal(rows.punches.length, 2459)
  assert.equal(rows.requests.length, 9)
  assert.ok(rows.punches.every((scan) => scan.machine && scan.raw_code))
  assert.ok(rows.requests.every((row) => row.leave_type && row.status))
  const db = buildDataset(rows)
  assert.equal(db.leaves.length, 8)
  assert.match(db.catalog.issues[0], /25.*4/)
  assert.doesNotMatch(JSON.stringify(db.catalog), /full_name|raw_code|scanned_at/)
  assert.equal(batchId(rows), batchId(readWorkbooks('docs')))
  const next = structuredClone(rows)
  next.punches[0].machine += '-2'
  assert.notEqual(batchId(next), batchId(rows))
  next.roster.push(next.roster[0])
  assert.throws(() => buildDataset(next), /duplicate roster/)
})

test('the reader shares one load and picks up a published batch without restarting', async () => {
  let version: string | undefined
  const loads: string[] = []
  const read = datasetReader(async () => version, async (id) => {
    loads.push(id)
    if (id === 'broken') throw new Error('offline')
    return id === 'a' ? rows : { ...rows, requests: [] }
  })
  await assert.rejects(read(), /No active/)
  version = 'a'
  const [first, second] = await Promise.all([read(), read()])
  assert.equal(first, second)
  assert.equal(await read(), first)
  const result = answer(first, { question: prompts.overview, context: { month: '2026-11' } })
  assert.equal(result.chart?.at(-1)?.hours, 252)
  version = 'broken'
  await assert.rejects(read(), /offline/)
  version = 'b'
  assert.equal((await read()).leaves.length, 0)
  assert.equal(first.leaves.length, 8)
  assert.deepEqual(loads, ['a', 'broken', 'b'])
})
