import test from 'node:test'
import assert from 'node:assert/strict'
import { calculate, overtime } from '../packages/attendance/calculate.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'
import { select, total } from '../apps/api/features/ask/analyze.ts'

const db = loadDataset('docs')
const month = '2026-11'
const department = 'ผู้ช่วยดูแล'

test('round down to complete half hours, using the start date for night work', () => {
  assert.equal(overtime('M', false, 17 * 3600 + 1799), 0)
  assert.equal(overtime('D', false, 19 * 3600 + 1800), 0.5)
  assert.equal(overtime('N', false, 31 * 3600 + 3599), 0.5)
  assert.equal(overtime('N', true, 31 * 3600 + 300), 11)
  assert.equal(overtime('D', true, 19 * 3600 + 480), 11)
  assert.equal(overtime('M', false, 16 * 3600), 0)
})

test('late November night shift belongs to November, including a repeated scan', () => {
  const midnight = Date.parse('2026-11-30T00:00:00Z') / 1000
  const entry = midnight + 19 * 3600
  const employee = {
    department,
    roster: new Map([['2026-11-30', 'N' as const]]),
    punches: [entry - 120, entry - 60, entry + 13 * 3600],
  }
  const { records, flags } = calculate(new Map([['T100', employee]]), [])
  assert.equal(records[0].date, '2026-11-30')
  assert.equal(records[0].hours, 1)
  assert.equal(records[0].end, '08:00 +1')
  assert.equal(flags.duplicates, 1)
})

test('three workbooks reconcile after excluding unresolved records', () => {
  assert.deepEqual(
    db.catalog.sources.map((s) => s.count),
    [2459, 54, 9],
  )
  assert.equal(db.employees.size, 27)
  assert.equal(db.leaves.length, 8)
  assert.ok(db.leaves.some((l) => l.id === 'T012'))
  assert.equal(db.records.length, 1211)
  assert.equal(total(select(db, { month: '2026-10' })), 34.5)
  assert.equal(total(select(db, { month })), 282)
  assert.equal(total(select(db, { department, month: '2026-10' })), 12)
  const selected = select(db, { department, month })
  assert.equal(total(selected), 252)
  const covers = selected.filter((r) => r.cover)
  assert.equal(covers.length, 22)
  assert.equal(total(covers), 242)
  assert.equal(new Set(covers.map((r) => r.id)).size, 7)
  assert.equal(covers.filter((r) => r.shift === 'N').length, 13)
})
