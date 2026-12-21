import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answer } from '../apps/api/features/ask/answer.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'
import { prompts } from '../packages/contracts/ask.ts'
import type { Context } from '../packages/contracts/ask.ts'
import { otSummary } from '../apps/api/features/analysis/summary.ts'

const db = loadDataset('docs')
const ask = (question: string, context: Context = { month: '2026-11' }) => answer(db, { question, context })
const first = ask(prompts.overview)
const context = first.context

test('interactive Qwen Code summary only contains monthly and departmental totals', () => {
  const catalog = { ...db.catalog, months: ['2026-09', ...db.catalog.months] }
  const report = otSummary({ ...db, catalog })
  assert.deepEqual(report.map(({ month, hours }) => [month, hours]), [
    ['2026-10', 34.5],
    ['2026-11', 282],
  ])
  assert.deepEqual(report[1].departments[0], { department: 'ผู้ช่วยดูแล', hours: 252, offDayHours: 242 })
  for (const item of report) {
    assert.deepEqual(Object.keys(item).sort(), ['departments', 'hours', 'month'])
    assert.equal(item.departments.reduce((sum, row) => sum + row.hours, 0), item.hours)
    for (const row of item.departments) {
      assert.deepEqual(Object.keys(row).sort(), ['department', 'hours', 'offDayHours'])
      assert.ok(db.catalog.departments.includes(row.department))
    }
  }
})

test('the executive question is answered with directly inspectable evidence', () => {
  assert.match(first.title, /ผู้ช่วยดูแล/)
  assert.deepEqual(
    first.chart?.map((x) => x.hours),
    [12, 252],
  )
  assert.equal(first.change, '+240 ชม.')
  assert.equal(first.evidence?.rows.length, 22)
  assert.deepEqual(first.evidence?.rows[0], ['10 พ.ย.', 'T008', 'OFF → D', '06:55', '19:08', '11'])
  assert.match(first.evidence?.rows[1][4] ?? '', /\+1/)
})

test('follow-ups keep the relevant scope and can reset to all departments', () => {
  const old = ask('แล้ว ต.ค. ล่ะ', context)
  assert.equal(old.context.department, 'ผู้ช่วยดูแล')
  assert.equal(old.chart?.at(-1)?.hours, 12)
  assert.equal(ask('พยาบาลล่ะ', old.context).chart?.at(-1)?.hours, 6.5)
  assert.equal(ask('แล้วครัวล่ะ', context).chart?.at(-1)?.hours, 9)
  const all = ask(prompts.compare, context)
  assert.equal(all.context.department, undefined)
  assert.equal(all.table?.rows.length, 4)
  assert.match(all.title, /282/)
})

test('leave, targets, dates and employee queries use the active context', () => {
  const leave = ask(prompts.leave, context)
  assert.equal(leave.table?.rows.length, 2)
  assert.match(leave.summary, /25 เวร/)
  assert.match(leave.advice ?? '', /ยังยืนยันไม่ได้/)
  assert.match(ask(prompts.target, context).title, /76 ชั่วโมง/)
  assert.match(ask('วันที่ 10 พ.ย.', context).title, /22 ชั่วโมง/)
  assert.match(ask('t 007 พ.ย.', context).title, /45 ชั่วโมง/)
  assert.match(ask('กะดึกวันหยุด', context).title, /143 ชั่วโมง/)
  assert.match(ask('T007 วันที่ 10 พ.ย.', context).title, /11 ชั่วโมง/)
})

test('unknown periods, codes and unrelated prompts never invent totals', () => {
  for (const q of ['เดือนธันวาคม', 'ม.ค. 2570', 'วันที่ 31 พ.ย.', 'T099', 'ค่าจ้าง OT กี่บาท', 'สวัสดี']) {
    const result = ask(q, context)
    assert.equal(result.chart, undefined, q)
    assert.equal(result.evidence, undefined, q)
  }
})
