import { datasetKey, otSummary } from '../apps/api/features/analysis/summary.ts'
import { connectAttendance } from '../packages/attendance/postgres.ts'

async function readSummary() {
  const db = connectAttendance()
  try {
    return otSummary(await db.read())
  } finally {
    await db.close()
  }
}

if (import.meta.main) {
  try {
    const summary = await readSummary()
    // /ot-web needs the dataset key to label the analysis it saves for the web.
    console.log(JSON.stringify(process.argv.includes('--web') ? { dataset: datasetKey(summary), months: summary } : summary))
  } catch {
    // Shell output can be included in a prompt. Keep connection details and stack traces local.
    console.error('Cannot read OT totals. Check DATABASE_URL, PostgreSQL and the attendance import.')
    process.exitCode = 1
  }
}
