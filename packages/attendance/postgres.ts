import postgres from 'postgres'
import { buildDataset, type AttendanceRows } from './rows.ts'
import type { Dataset } from './model.ts'

const hints: Record<string, string> = {
  ECONNREFUSED: 'PostgreSQL refused the connection. Check docker compose ps postgres and DATABASE_URL.',
  ETIMEDOUT: 'PostgreSQL connection timed out. Check the host and port in DATABASE_URL.',
  CONNECT_TIMEOUT: 'PostgreSQL connection timed out. Check the host and port in DATABASE_URL.',
  ENOTFOUND: 'PostgreSQL host not found. Check DATABASE_URL.',
  '28P01': 'PostgreSQL authentication failed. Check DATABASE_URL against the credentials used when the database volume was initialized.',
  '3D000': 'PostgreSQL database does not exist. Check the database name in DATABASE_URL.',
  '42501': 'PostgreSQL permission denied. Check the privileges on the attendance schema.',
  '42P01': 'Attendance tables are missing. Run npm run data:import.',
  '57P03': 'PostgreSQL is still starting. Check docker compose logs postgres.',
}

export function attendanceError(error: unknown) {
  const code = (error as NodeJS.ErrnoException)?.code
  if (code && hints[code]) return '[' + code + '] ' + hints[code]
  const message = error instanceof Error ? error.message : 'Attendance startup failed'
  return (code ? '[' + code + '] ' : '') + message.replace(/postgres(?:ql)?:\/\/\S+/gi, '[DATABASE_URL]')
}

export function attendanceSql(url = process.env.DATABASE_URL) {
  if (!url || !/^postgres(ql)?:\/\//.test(url)) throw new Error('Set DATABASE_URL for PostgreSQL')
  return postgres(url, {
    max: 4, connect_timeout: 5, idle_timeout: 30, onnotice: () => {},
    // OID 1114 is timestamp without time zone. The default Date serializer
    // shifts Excel wall times to UTC before PostgreSQL drops the offset.
    types: {
      wallTime: { to: 1114, from: [1114], serialize: String, parse: String },
    },
  })
}

type Reader = postgres.Sql | postgres.TransactionSql

export async function activeBatch(sql: Reader) {
  const [active] = await sql<{ batch_id: string }[]>`
    SELECT batch_id FROM attendance.active_import WHERE slot = 1`
  return active?.batch_id
}

// PostgreSQL JSON preserves local ISO dates and timestamps without a JS Date conversion.
// Project only workbook columns and keep the original workbook order.
export async function readRows(sql: Reader, batch: string): Promise<AttendanceRows> {
  async function read<K extends keyof AttendanceRows>(
    table: string,
    columns: (keyof AttendanceRows[K][number] & string)[],
  ) {
    const fields: string[] = columns
    const rows = await sql<{ item: AttendanceRows[K][number] }[]>`
      SELECT row_to_json(entry) AS item FROM (
        SELECT ${sql(fields)} FROM attendance.${sql(table)}
        WHERE batch_id = ${batch} ORDER BY seq
      ) AS entry`
    return rows.map(({ item }) => item)
  }
  const [sources, employees, roster, punches, requests] = await Promise.all([
    read<'sources'>('sources', ['label', 'filename', 'note', 'count']),
    read<'employees'>('employees', ['employee_id', 'full_name', 'department']),
    read<'roster'>('roster', ['employee_id', 'work_date', 'shift']),
    read<'punches'>('punches', ['employee_id', 'raw_code', 'scanned_at', 'machine']),
    read<'requests'>('leave_requests', ['employee_id', 'raw_code', 'leave_type', 'starts_on', 'ends_on', 'status']),
  ])
  return { sources, employees, roster, punches, requests }
}

// Batches are immutable. Each request checks only the active ID unless a new import was committed.
export function datasetReader(
  version: () => Promise<string | undefined>,
  load: (id: string) => Promise<AttendanceRows>,
) {
  let snapshot: { id: string; dataset: Dataset } | undefined
  let pending: Promise<Dataset> | undefined
  async function current() {
    const id = await version()
    if (!id) throw new Error('No active attendance import. Run npm run data:import')
    if (snapshot?.id !== id) snapshot = { id, dataset: buildDataset(await load(id)) }
    return snapshot.dataset
  }
  return () => {
    pending ??= current().finally(() => { pending = undefined })
    return pending
  }
}

export function connectAttendance(url = process.env.DATABASE_URL) {
  const sql = attendanceSql(url)
  return {
    read: datasetReader(() => activeBatch(sql), (id) => readRows(sql, id)),
    close: () => sql.end({ timeout: 5 }),
  }
}
