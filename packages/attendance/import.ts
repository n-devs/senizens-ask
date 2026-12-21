import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type postgres from 'postgres'
import { activeBatch, readRows } from './postgres.ts'
import { buildDataset, type AttendanceRows } from './rows.ts'
import { readWorkbooks } from './workbooks.ts'

export function batchId(rows: AttendanceRows) {
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex')
}

function mismatch(location: string): never {
  throw new Error('PostgreSQL import verification failed at ' + location + '. No changes committed.')
}

export function verifyRows(expected: AttendanceRows, actual: AttendanceRows) {
  for (const key of Object.keys(expected) as (keyof AttendanceRows)[]) {
    const table = key === 'requests' ? 'leave_requests' : key
    const before = expected[key]
    const after = actual[key]
    if (before.length !== after.length)
      mismatch(table + ' (expected ' + before.length + ' rows, got ' + after.length + ')')
    for (const [i, row] of before.entries()) {
      const saved = after[i]
      if (isDeepStrictEqual(row, saved)) continue
      const field = Object.keys(row).find(name => Reflect.get(row, name) !== Reflect.get(saved, name))
      mismatch(table + ' row ' + (i + 1) + ' column ' + (field ?? '(row structure)'))
    }
  }
}

async function insertRows(tx: postgres.TransactionSql, batch: string, rows: AttendanceRows) {
  const tables = {
    sources: rows.sources,
    employees: rows.employees,
    roster: rows.roster,
    punches: rows.punches,
    leave_requests: rows.requests,
  }
  for (const [name, items] of Object.entries(tables)) {
    for (let start = 0; start < items.length; start += 500) {
      const chunk = items.slice(start, start + 500).map((item, i) => ({
        batch_id: batch, seq: start + i + 1, ...item,
      }))
      await tx`INSERT INTO attendance.${tx(name)} ${tx(chunk)}`
    }
  }
}

export async function importAttendance(sql: postgres.Sql, folder: string, onlyIfEmpty = false) {
  // Serialize simultaneous first runs and publish the new batch only after a lossless round trip.
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(771205, 1)`
    await tx.file(new URL('./schema.sql', import.meta.url))
    const active = await activeBatch(tx)
    if (onlyIfEmpty && active) return { batch: active, action: 'existing' }

    const rows = readWorkbooks(folder)
    const expected = buildDataset(rows)
    const batch = batchId(rows)
    const inserted = await tx`
      INSERT INTO attendance.imports (batch_id) VALUES (${batch})
      ON CONFLICT (batch_id) DO NOTHING RETURNING batch_id`
    if (inserted.length) await insertRows(tx, batch, rows)

    const stored = await readRows(tx, batch)
    verifyRows(rows, stored)
    if (!isDeepStrictEqual(buildDataset(stored), expected)) mismatch('calculated attendance dataset')
    if (active !== batch) {
      await tx`INSERT INTO attendance.active_import (slot, batch_id) VALUES (1, ${batch})
        ON CONFLICT (slot) DO UPDATE SET batch_id = EXCLUDED.batch_id`
    }
    return {
      batch,
      action: inserted.length ? 'imported' : active === batch ? 'unchanged' : 'reactivated',
      employees: rows.employees.length,
      roster: rows.roster.length,
      punches: rows.punches.length,
      leaveRequests: rows.requests.length,
      records: expected.records.length,
    }
  })
}
