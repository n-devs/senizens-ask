import { fileURLToPath } from 'node:url'
import { attendanceError, attendanceSql } from '../packages/attendance/postgres.ts'
import { importAttendance } from '../packages/attendance/import.ts'

export async function runImport(onlyIfEmpty = false) {
  const sql = attendanceSql()
  try {
    const result = await importAttendance(sql, fileURLToPath(new URL('../docs/', import.meta.url)), onlyIfEmpty)
    console.log('PostgreSQL attendance:', result)
  } finally {
    await sql.end()
  }
}

if (import.meta.main) {
  try {
    await runImport()
  } catch (error) {
    console.error('Attendance import failed:', attendanceError(error))
    process.exitCode = 1
  }
}
