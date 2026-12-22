// Shared guards for the read-only database explorer plugins.

// Field, column and key names whose values are never shown (password hashes, sessions, keys).
export const sensitiveName = /pass(word)?|hash|secret|token|api[_-]?key|session|credential/i
export const masked = '•••• ปิดบัง'

// Deeply replaces values stored under sensitive names.
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 12 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1))
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, sensitiveName.test(key) ? masked : redact(item, depth + 1)]))
}

// One display-safe cell: dates as ISO, big numbers as text, binary as a short hex preview.
export function cell(value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? String(value) : value.toISOString()
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Uint8Array) return '\\x' + Buffer.from(value.subarray(0, 32)).toString('hex') + (value.length > 32 ? '…' : '')
  if (typeof value === 'string') return value.length > 4000 ? value.slice(0, 4000) + '…' : value
  if (typeof value === 'object') return redact(JSON.parse(JSON.stringify(value, (_k, v) => typeof v === 'bigint' ? v.toString() : v)))
  return value
}

// Ad-hoc SQL: one read statement. The real protection is the restricted, read-only
// role it runs as; this check rejects obvious escapes and keeps errors understandable.
export function checkSql(text: unknown): string {
  if (typeof text !== 'string') throw new ExplorerInputError('กรุณาพิมพ์ SQL')
  const statement = text.trim().replace(/;\s*$/, '')
  if (!statement) throw new ExplorerInputError('กรุณาพิมพ์ SQL')
  if (statement.length > 4000) throw new ExplorerInputError('SQL ยาวเกิน 4,000 ตัวอักษร')
  const code = statement.replace(/'(?:[^']|'')*'/g, "''").replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
  if (code.includes(';')) throw new ExplorerInputError('รันได้ครั้งละหนึ่งคำสั่ง')
  if (!/^\s*(select|with|table|values|explain|show)\b/i.test(code))
    throw new ExplorerInputError('อ่านได้อย่างเดียว: ใช้ SELECT, WITH, TABLE, VALUES, EXPLAIN หรือ SHOW')
  if (/\b(set_config|session_authorization|pg_sleep\w*|lo_\w+|dblink\w*|pg_read_\w+|pg_ls_\w+|copy|pg_terminate_backend|pg_cancel_backend)\b/i.test(code))
    throw new ExplorerInputError('คำสั่งหรือฟังก์ชันนี้ไม่อนุญาตใน Explorer')
  if (/^\s*explain\b/i.test(code) && /\banalyze\b/i.test(code))
    throw new ExplorerInputError('EXPLAIN ANALYZE ไม่อนุญาต ใช้ EXPLAIN อย่างเดียว')
  return statement
}

// MongoDB filters: plain JSON object, no server-side JavaScript.
export function checkFilter(text: unknown): Record<string, unknown> {
  if (text === undefined || text === null || text === '') return {}
  let filter: unknown
  try { filter = typeof text === 'string' ? JSON.parse(text) : text }
  catch { throw new ExplorerInputError('Filter ต้องเป็น JSON object') }
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) throw new ExplorerInputError('Filter ต้องเป็น JSON object')
  const banned = (value: unknown, depth = 0): boolean => depth > 20 || (!!value && typeof value === 'object' &&
    Object.entries(value).some(([key, item]) => ['$where', '$function', '$accumulator'].includes(key) || banned(item, depth + 1)))
  if (banned(filter)) throw new ExplorerInputError('ไม่อนุญาต $where, $function หรือ $accumulator')
  return filter as Record<string, unknown>
}

export class ExplorerInputError extends Error {}

export const pageSize = (value: unknown, fallback = 50, max = 200) =>
  Number.isInteger(value) && (value as number) > 0 ? Math.min(value as number, max) : fallback
export const offset = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 ? Math.min(value as number, 1_000_000) : 0
