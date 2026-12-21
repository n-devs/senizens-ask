import { createHash } from 'node:crypto'
import { group, select, total } from '../ask/analyze.ts'
import type { Dataset } from '../../../../packages/attendance/model.ts'

// Only these aggregates enter Qwen Code prompts. Never return raw attendance rows.
export function otSummary(db: Dataset) {
  return db.catalog.months.slice(-2).map((month) => {
    const rows = select(db, { month })
    const offDays = new Map(group(rows.filter((row) => row.cover), 'department'))
    return {
      month,
      hours: total(rows),
      departments: group(rows, 'department').map(([department, hours]) => ({
        department, hours, offDayHours: offDays.get(department) ?? 0,
      })),
    }
  })
}

// Identifies the totals an analysis was written from, so the web can flag it after a new import.
export function datasetKey(summary: ReturnType<typeof otSummary>) {
  return createHash('sha256').update(JSON.stringify(summary)).digest('hex').slice(0, 12)
}
