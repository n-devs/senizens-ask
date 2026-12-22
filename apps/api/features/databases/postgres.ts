import postgres from 'postgres'
import { attendanceSql } from '../../../../packages/attendance/postgres.ts'
import { cell, checkSql, ExplorerInputError, masked, offset, pageSize, sensitiveName } from './safety.ts'

// Ad-hoc SQL runs as this role: no login, not a superuser, SELECT on
// non-sensitive columns only. Even row_to_json(users) cannot read a password hash.
export const readerRole = 'senizens_db_reader'
const quote = (name: string) => '"' + name.replace(/"/g, '""') + '"'

export interface PgTable { schema: string; name: string; rows: number; columns: { name: string; type: string; masked: boolean }[] }

export function postgresExplorer(url: string) {
  const sql = attendanceSql(url)
  let reader: Promise<void> | undefined

  async function tables(): Promise<PgTable[]> {
    const [columns, sizes] = await Promise.all([
      sql<{ table_schema: string; table_name: string; column_name: string; data_type: string }[]>`
        SELECT c.table_schema, c.table_name, c.column_name, c.data_type
        FROM information_schema.columns c
        JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE t.table_type = 'BASE TABLE' AND c.table_schema NOT IN ('pg_catalog', 'information_schema')
        ORDER BY c.table_schema, c.table_name, c.ordinal_position`,
      sql<{ schema: string; name: string; rows: string }[]>`
        SELECT n.nspname AS schema, c.relname AS name, GREATEST(c.reltuples, 0)::bigint AS rows
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r'`,
    ])
    const result = new Map<string, PgTable>()
    for (const row of columns) {
      const key = row.table_schema + '.' + row.table_name
      if (!result.has(key)) {
        const size = sizes.find((item) => item.schema === row.table_schema && item.name === row.table_name)
        result.set(key, { schema: row.table_schema, name: row.table_name, rows: Number(size?.rows ?? 0), columns: [] })
      }
      result.get(key)!.columns.push({ name: row.column_name, type: row.data_type, masked: sensitiveName.test(row.column_name) })
    }
    return [...result.values()]
  }

  async function find(schema: unknown, name: unknown) {
    const table = (await tables()).find((item) => item.schema === schema && item.name === name)
    if (!table) throw new ExplorerInputError('ไม่พบตาราง')
    return table
  }

  async function overview() {
    const [[server], list] = await Promise.all([
      sql<{ version: string; database: string; size: string }[]>`
        SELECT current_setting('server_version') AS version, current_database() AS database,
          pg_size_pretty(pg_database_size(current_database())) AS size`,
      tables(),
    ])
    return { server, tables: list }
  }

  // Table browser. Sensitive columns are never selected, only shown as masked.
  async function rows(schema: unknown, name: unknown, limit: unknown, skip: unknown) {
    const table = await find(schema, name)
    const visible = table.columns.filter((column) => !column.masked).map((column) => column.name)
    const size = pageSize(limit)
    const from = offset(skip)
    const target = quote(table.schema) + '.' + quote(table.name)
    const select = visible.length ? visible.map(quote).join(', ') : 'NULL AS "-"'
    const [data, [count]] = await sql.begin('read only', async (tx) => {
      await tx`SET LOCAL statement_timeout = '5s'`
      return Promise.all([
        tx.unsafe(`SELECT ${select} FROM ${target} ORDER BY 1 LIMIT ${size} OFFSET ${from}`),
        tx.unsafe(`SELECT count(*)::bigint AS total FROM ${target}`),
      ])
    })
    return {
      columns: table.columns.map((column) => column.name),
      rows: data.map((row) => table.columns.map((column) => column.masked ? masked : cell(row[column.name]))),
      total: Number(count.total), offset: from, limit: size,
    }
  }

  // Grants are refreshed once per process so new tables become queryable.
  async function prepareReader() {
    const list = await tables()
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(81724077)`
      const [exists] = await tx`SELECT 1 FROM pg_roles WHERE rolname = ${readerRole}`
      if (!exists) await tx.unsafe(`CREATE ROLE ${readerRole} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`)
      for (const schema of new Set(list.map((table) => table.schema)))
        await tx.unsafe(`GRANT USAGE ON SCHEMA ${quote(schema)} TO ${readerRole}`)
      for (const table of list) {
        const target = quote(table.schema) + '.' + quote(table.name)
        // Column grants only: a table-wide grant would include the sensitive columns.
        await tx.unsafe(`REVOKE ALL ON ${target} FROM ${readerRole}`)
        const allowed = table.columns.filter((column) => !column.masked).map((column) => quote(column.name))
        if (allowed.length) await tx.unsafe(`GRANT SELECT (${allowed.join(', ')}) ON ${target} TO ${readerRole}`)
      }
    })
  }

  async function query(text: unknown) {
    const statement = checkSql(text)
    reader ??= prepareReader().catch((error) => { reader = undefined; throw error })
    await reader
    const started = performance.now()
    const wrap = /^\s*(select|with|table|values)\b/i.test(statement)
    const result = await sql.begin('read only', async (tx) => {
      await tx`SET LOCAL statement_timeout = '5s'`
      await tx.unsafe(`SET LOCAL ROLE ${readerRole}`)
      return tx.unsafe(wrap ? `SELECT * FROM (${statement}\n) AS result LIMIT 501` : statement)
    })
    const columns = (result.columns ?? []).map((column) => column.name)
    const truncated = result.length > 500
    return {
      columns,
      rows: result.slice(0, 500).map((row) => columns.map((name) => sensitiveName.test(name) ? masked : cell(row[name]))),
      truncated, ms: Math.round(performance.now() - started),
    }
  }

  return { overview, rows, query, close: () => sql.end({ timeout: 2 }) }
}
export type PostgresExplorer = ReturnType<typeof postgresExplorer>
export const isPostgresError = (error: unknown): error is postgres.PostgresError => error instanceof postgres.PostgresError
