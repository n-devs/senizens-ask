import { dayLabel, monthLabel, numberText } from '../../../../packages/contracts/ask.ts'
import type { Context, Grid } from '../../../../packages/contracts/ask.ts'
import { onLeave } from '../../../../packages/attendance/model.ts'
import type { Dataset, RecordOT } from '../../../../packages/attendance/model.ts'

export function select(db: Dataset, { month, department, employee, day, shift }: Context) {
  return db.records.filter(
    (row) =>
      row.date.startsWith(month) &&
      (!shift || row.shift === shift) &&
      (!department || row.department === department) &&
      (!employee || row.id === employee) &&
      (!day || Number(row.date.slice(8)) === day),
  )
}

export const total = (rows: RecordOT[]) => rows.reduce((sum, r) => sum + r.hours, 0)

export function group(rows: RecordOT[], key: 'department' | 'date' | 'id') {
  const values = new Map<string, number>()
  for (const row of rows) values.set(row[key], (values.get(row[key]) ?? 0) + row.hours)
  return [...values].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

export function evidence(rows: RecordOT[]): Grid {
  return {
    columns: ['วันเริ่มเวร', 'รหัส', 'กะ', 'เข้า', 'ออก', 'OT (ชม.)'],
    rows: rows
      .filter((r) => r.hours > 0)
      .toSorted((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
      .map((r) => [
        dayLabel(r.date),
        r.id,
        (r.cover ? 'OFF → ' : '') + r.shift,
        r.start,
        r.end,
        numberText(r.hours),
      ]),
  }
}

export function leaveSummary(db: Dataset, scope: Context, cover: RecordOT[]) {
  const items = db.leaves.flatMap((leave) => {
    const person = db.employees.get(leave.id)
    if (
      !person ||
      (scope.department && person.department !== scope.department) ||
      (scope.employee && scope.employee !== leave.id)
    )
      return []
    const dates = [...person.roster].filter(
      ([date, shift]) =>
        date.startsWith(scope.month) &&
        onLeave(leave, date) &&
        (!scope.shift || scope.shift === shift) &&
        (!scope.day || Number(date.slice(8)) === scope.day),
    )
    if (!dates.length) return []
    return [
      { ...leave, department: person.department, planned: dates.filter(([, s]) => s !== 'OFF').length },
    ]
  })
  const overlap = cover.filter((r) =>
    items.some((l) => l.department === r.department && onLeave(l, r.date)),
  )
  const staff = new Set(items.map((l) => l.id)).size
  const table = {
    columns: ['รหัส', 'เริ่มลา', 'ถึง', 'เวรที่ตรงวันลา'],
    rows: items.map((r) => [r.id, dayLabel(r.start), dayLabel(r.end), String(r.planned)]),
  }
  return { table, staff, overlap, planned: items.reduce((n, item) => n + item.planned, 0) }
}

export function metrics(db: Dataset, scope: Context) {
  const rows = select(db, scope)
  const cover = rows.filter((r) => r.cover)
  const hours = total(rows)
  const previous = db.catalog.months[db.catalog.months.indexOf(scope.month) - 1]
  const before = previous ? select(db, { ...scope, month: previous }) : []
  const previousHours = total(before)
  const delta = hours - previousHours
  const change = previous ? (delta > 0 ? '+' : '') + numberText(delta) + ' ชม.' : undefined
  const chart = [
    ...(previous ? [{ label: monthLabel(previous), hours: previousHours }] : []),
    { label: monthLabel(scope.month), hours },
  ]
  const subject = scope.employee ?? scope.department ?? 'ทุกแผนก'
  const when =
    (scope.day ? scope.day + ' ' : '') + monthLabel(scope.month) + (scope.shift ? ' กะ ' + scope.shift : '')
  return { rows, cover, hours, before, previous, delta, change, chart, subject, when }
}
