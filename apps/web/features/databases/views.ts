import { button, details, div, p, pre, span, strong, summary, table, tbody, td, th, thead, tr } from '@elitjs/el'
import type { Child } from '@elitjs/core'
import { Braces, Copy, ListTree, Lock, Table2, X } from 'lucide'
import { action, icon } from '../../shared/ui.ts'

// Shared views for the database explorers: every result becomes a Dataset that
// can be shown as a table, as JSON, or as an expandable tree, with row details.
export type View = 'table' | 'json' | 'tree'
export type Grid = { columns: string[]; rows: unknown[][] }
export interface Dataset {
  grid: Grid
  // What the JSON and tree views show (usually one object per row).
  value: unknown
  // One row as an object, for the detail panel; undefined when rows have no detail.
  row?: (index: number) => unknown
}

const isMasked = (value: unknown) => typeof value === 'string' && value.startsWith('••••')
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

// --- Converting each store's results ---------------------------------------

export function fromGrid(grid: Grid): Dataset {
  const objects = grid.rows.map((row) => Object.fromEntries(grid.columns.map((name, i) => [name, row[i]])))
  return { grid, value: objects, row: (i) => objects[i] }
}

// MongoDB documents: one column per top-level field, in first-seen order.
export function fromDocuments(documents: unknown[]): Dataset {
  const columns: string[] = []
  for (const doc of documents) if (isObject(doc)) for (const key of Object.keys(doc)) if (!columns.includes(key)) columns.push(key)
  const rows = documents.map((doc) => columns.map((key) => isObject(doc) ? doc[key] : undefined))
  return { grid: { columns, rows }, value: documents, row: (i) => documents[i] }
}

// ChromaDB records: id and document, then each metadata field as its own column.
export function fromRecords(records: { id: string; document: unknown; metadata: unknown }[]): Dataset {
  const keys: string[] = []
  for (const record of records) if (isObject(record.metadata)) for (const key of Object.keys(record.metadata)) if (!keys.includes(key)) keys.push(key)
  const rows = records.map((record) => [record.id, record.document, ...keys.map((key) => isObject(record.metadata) ? record.metadata[key] : undefined)])
  return { grid: { columns: ['id', 'document', ...keys.map((key) => 'metadata.' + key)], rows }, value: records, row: (i) => records[i] }
}

// Redis values by type: hashes as field/value, sorted sets as member/score, lists by index.
export function fromRedis(type: string, value: unknown): Dataset {
  if (type === 'zset' && Array.isArray(value)) {
    const pairs = value.filter((_, i) => i % 2 === 0).map((member, i) => ({ member, score: Number(value[i * 2 + 1]) }))
    return { grid: { columns: ['member', 'score'], rows: pairs.map((pair) => [pair.member, pair.score]) }, value: pairs, row: (i) => pairs[i] }
  }
  if (Array.isArray(value))
    return { grid: { columns: ['index', 'value'], rows: value.map((item, i) => [i, item]) }, value, row: (i) => value[i] }
  if (isObject(value))
    return { grid: { columns: ['field', 'value'], rows: Object.entries(value) }, value, row: (i) => Object.values(value)[i] }
  return { grid: { columns: ['value'], rows: [[value]] }, value }
}

// --- Rendering ---------------------------------------------------------------

function text(value: unknown) {
  if (value === null || value === undefined) return ''
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}
function valueCell(value: unknown) {
  if (value === null || value === undefined) return td({ className: 'db-null' }, 'NULL')
  if (isMasked(value)) return td({ className: 'db-masked' }, icon(Lock, 12), ' ปิดบัง')
  const shown = text(value)
  return td({ title: shown.length > 80 ? shown.slice(0, 2000) : '', className: typeof value === 'number' ? 'db-number' : typeof value === 'object' ? 'db-object' : '' },
    shown.length > 120 ? shown.slice(0, 120) + '…' : shown)
}

export function dataGrid({ columns, rows }: Grid, selected?: number, pick?: (index: number) => void) {
  if (!columns.length) return p({ className: 'empty' }, 'ไม่มีคอลัมน์')
  return div({ className: 'db-grid', tabindex: 0 }, table(
    thead(tr(th({ className: 'db-index' }, '#'), columns.map((name) => th(name)))),
    tbody(rows.length
      ? rows.map((row, i) => tr(
        pick ? { className: 'db-row' + (selected === i ? ' selected' : ''), title: 'คลิกเพื่อดูรายละเอียดแถว', onClick: () => pick(i) } : {},
        td({ className: 'db-index' }, i + 1), row.map(valueCell)))
      : tr(td({ colSpan: columns.length + 1, className: 'db-empty-row' }, 'ไม่มีข้อมูล'))),
  ))
}

export const jsonBlock = (value: unknown) => pre({ className: 'db-json' }, JSON.stringify(value, null, 2) ?? 'undefined')

// Expandable tree; the first levels start open and very large values are capped.
export function tree(value: unknown, open = 2) {
  let budget = 2000
  function leaf(value: unknown) {
    if (value === null || value === undefined) return span({ className: 'db-t-null' }, 'null')
    if (isMasked(value)) return span({ className: 'db-masked' }, icon(Lock, 11), ' ปิดบัง')
    if (typeof value === 'string') return span({ className: 'db-t-string' }, JSON.stringify(value.length > 500 ? value.slice(0, 500) + '…' : value))
    return span({ className: 'db-t-' + typeof value }, String(value))
  }
  function node(key: string | number | undefined, value: unknown, depth: number): Child {
    if (--budget < 0) return budget === -1 ? div({ className: 'db-t-more' }, '… ข้อมูลมีขนาดใหญ่ แสดงบางส่วน') : null
    const label = key === undefined ? null : span({ className: 'db-t-key' }, String(key), ': ')
    if (value && typeof value === 'object' && !isMasked(value)) {
      const entries = Array.isArray(value) ? value.map((item, i) => [i, item] as const) : Object.entries(value)
      const shape = Array.isArray(value) ? '[' + entries.length + ']' : '{' + entries.length + '}'
      if (!entries.length) return div({ className: 'db-t-line' }, label, span({ className: 'db-t-shape' }, Array.isArray(value) ? '[]' : '{}'))
      return details({ className: 'db-t-node', open: depth < open },
        summary(label, span({ className: 'db-t-shape' }, shape)),
        div({ className: 'db-t-children' }, entries.map(([childKey, child]) => node(childKey, child, depth + 1))))
    }
    return div({ className: 'db-t-line' }, label, leaf(value))
  }
  return div({ className: 'db-tree' }, node(undefined, value, 0))
}

export function viewSwitch(view: View, choose: (view: View) => void) {
  const option = (value: View, label: string, symbol: typeof Table2) =>
    button({
      type: 'button', className: 'db-view' + (view === value ? ' active' : ''), 'aria-pressed': String(view === value),
      onClick: () => choose(value),
    }, icon(symbol, 14), label)
  return div({ className: 'db-views', role: 'group', 'aria-label': 'มุมมองข้อมูล' },
    option('table', 'ตาราง', Table2), option('json', 'JSON', Braces), option('tree', 'Tree', ListTree))
}

// The chosen view of a dataset, plus the detail panel for a clicked table row.
export function present(data: Dataset, view: View, detail: number | undefined, pick: (index: number | undefined) => void) {
  if (view === 'json') return jsonBlock(data.value)
  if (view === 'tree') return tree(data.value)
  const row = detail !== undefined && data.row ? data.row(detail) : undefined
  return [
    dataGrid(data.grid, detail, data.row ? pick : undefined),
    detail !== undefined && row !== undefined && div({ className: 'db-detail' },
      div({ className: 'db-detail-head' },
        strong('รายละเอียดแถวที่ ' + (detail + 1)),
        action('chip', 'คัดลอก JSON ของแถวนี้', () => void navigator.clipboard?.writeText(JSON.stringify(row, null, 2)), icon(Copy, 14), 'คัดลอก JSON'),
        action('square', 'ปิดรายละเอียด', () => pick(undefined), icon(X, 15))),
      tree(row, 3)),
  ]
}
