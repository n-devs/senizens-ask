import { render } from '@elitjs/dom'
import { button, div, form, h1, h2, input, label, p, small, span, strong, textarea } from '@elitjs/el'
import type { Child } from '@elitjs/core'
import {
  Boxes, ChevronLeft, ChevronRight, Database, KeyRound, Leaf, Lock, LogOut, MessageSquareText, Play, Puzzle, RefreshCw, Search, Table2, Zap,
  type IconNode,
} from 'lucide'
import { pluginsHref, type PluginId } from '../../../../packages/contracts/plugins.ts'
import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import { dbRequest, type DatabaseKind } from '../../shared/api.ts'
import { action, brand, icon } from '../../shared/ui.ts'
import { signOut } from '../auth/login.ts'
import { fromDocuments, fromGrid, fromRecords, fromRedis, present, viewSwitch, type Dataset, type Grid, type View } from './views.ts'

// Read-only explorers for PostgreSQL, MongoDB, Redis and ChromaDB (Super Admin plugins).
export const databasePlugins: Partial<Record<PluginId, DatabaseKind>> = {
  'postgres-ui': 'postgres', 'mongodb-ui': 'mongo', 'redis-ui': 'redis', 'chromadb-ui': 'chroma',
}
const titles: Record<DatabaseKind, { name: string; symbol: IconNode; note: string }> = {
  postgres: { name: 'PostgreSQL', symbol: Database, note: 'ข้อมูลลงเวลา ตารางเวร ใบลา และบัญชีผู้ใช้' },
  mongo: { name: 'MongoDB', symbol: Leaf, note: 'การตั้งค่าระบบและสถานะ Plugins' },
  redis: { name: 'Redis', symbol: Zap, note: 'แคชการตั้งค่าและ Session (ค่า Session ถูกปิดบัง)' },
  chroma: { name: 'ChromaDB', symbol: Boxes, note: 'คลังความรู้และความจำของ Agent (ความจำส่วนตัวถูกปิดบัง)' },
}

function pager(from: number, limit: number, total: number, go: (offset: number) => void) {
  const end = Math.min(from + limit, total)
  return div({ className: 'db-pager' },
    small(total ? (from + 1).toLocaleString('th-TH') + '–' + end.toLocaleString('th-TH') + ' จาก ' + total.toLocaleString('th-TH') : '0 รายการ'),
    action('square', 'หน้าก่อน', () => go(Math.max(0, from - limit)), icon(ChevronLeft, 16)),
    action('square', 'หน้าถัดไป', () => { if (end < total) go(from + limit) }, icon(ChevronRight, 16)))
}
const ttlText = (ms: number) => ms === -1 ? 'ไม่หมดอายุ' : ms < 0 ? 'หมดอายุแล้ว'
  : ms < 60000 ? Math.ceil(ms / 1000) + ' วินาที' : ms < 3600000 ? Math.round(ms / 60000) + ' นาที'
  : ms < 86400000 ? (ms / 3600000).toFixed(1) + ' ชั่วโมง' : (ms / 86400000).toFixed(1) + ' วัน'

export async function showDatabase(kind: DatabaseKind, user: UserProfile) {
  const meta = titles[kind]
  const raw = user.role === 'superadmin'
  let server: Record<string, unknown> = {}
  let error = ''
  let busy = false
  let filter = ''
  // The chosen view is remembered per database; a clicked row opens its details.
  const viewKey = 'senizens.db-view.' + kind
  let view: View = (['table', 'json', 'tree'] as const).find((item) => item === localStorage.getItem(viewKey))
    ?? (kind === 'mongo' ? 'json' : 'table')
  let detail: number | undefined
  const chooseView = (next: View) => {
    view = next
    detail = undefined
    try { localStorage.setItem(viewKey, next) } catch { /* storage disabled */ }
    paint()
  }
  const pickDetail = (index: number | undefined) => { detail = detail === index ? undefined : index; paint() }
  // View switcher on the left, paging on the right.
  const toolbar = (...right: Child[]) => div({ className: 'db-toolbar' }, viewSwitch(view, chooseView), ...right)
  const show = (data: Dataset) => present(data, view, detail, pickDetail)
  // Per-kind state
  let pgTables: { schema: string; name: string; rows: number; columns: { name: string; type: string; masked: boolean }[] }[] = []
  let selected = ''
  let mode: 'data' | 'sql' = 'data'
  let page: (Grid & { total: number; offset: number; limit: number }) | undefined
  let sql = ''
  let result: (Grid & { truncated: boolean; ms: number }) | undefined
  let collections: { name: string; count: number; private?: boolean; dimension?: number | null; metadata?: object }[] = []
  let docs: { documents?: unknown[]; records?: { id: string; document: unknown; metadata: unknown }[]; total: number; offset: number; limit: number } | undefined
  let where = ''
  let pattern = '*'
  let keys: { key: string; type: string; ttl: number }[] = []
  let cursor = '0'
  let key: { key: string; type: string; ttl: number; length?: number; value: unknown; masked: boolean } | undefined

  async function run(task: () => Promise<void>) {
    busy = true; error = ''; detail = undefined; paint()
    try { await task() } catch (failure) { error = failure instanceof Error ? failure.message : 'เกิดข้อผิดพลาด' }
    busy = false; paint()
  }

  async function load() {
    const data = await dbRequest<Record<string, unknown>>(kind)
    server = (data.server ?? {}) as Record<string, unknown>
    if (kind === 'postgres') pgTables = data.tables as typeof pgTables
    if (kind === 'mongo' || kind === 'chroma') collections = data.collections as typeof collections
    if (kind === 'redis') await scan(true)
  }
  async function openTable(name: string, offset = 0) {
    const [schema, tableName] = name.split('.')
    selected = name
    page = await dbRequest(kind, 'rows', { schema, table: tableName, offset, limit: 50 })
    if (!sql) sql = 'SELECT * FROM "' + schema + '"."' + tableName + '" LIMIT 50'
  }
  async function runSql() { result = await dbRequest(kind, 'query', { sql }) }
  async function openCollection(name: string, offset = 0) {
    if (name !== selected) where = ''
    selected = name
    docs = kind === 'mongo'
      ? await dbRequest(kind, 'find', { collection: name, filter: where || undefined, offset, limit: 20 })
      : await dbRequest(kind, 'records', { collection: name, where: where || undefined, offset, limit: 20 })
  }
  async function scan(reset: boolean) {
    const data = await dbRequest<{ keys: typeof keys; cursor: string }>(kind, 'scan', { pattern, cursor: reset ? '0' : cursor })
    keys = reset ? data.keys : [...keys, ...data.keys]
    cursor = data.cursor
  }
  async function openKey(name: string) { selected = name; key = await dbRequest(kind, 'key', { key: name }) }

  const needle = () => filter.trim().toLowerCase()
  // Redis keys share long prefixes: shorten hashes and keep the distinctive end visible.
  const shortKey = (name: string) => {
    const compact = name.split(':').map((part) => /^[a-f0-9]{24,}$/i.test(part) ? part.slice(0, 8) + '…' : part).join(':')
    return compact.length > 34 ? '…' + compact.slice(-33) : compact
  }
  const sideItem = (name: string, detail: Child, symbol: IconNode, onOpen: () => void, extra?: Child) =>
    button({ type: 'button', className: 'db-item' + (selected === name ? ' active' : ''), title: name, onClick: onOpen },
      icon(symbol, 15), span({ className: 'db-item-name' }, kind === 'redis' ? shortKey(name) : name.split('.').at(-1)!), extra, small(detail))

  function sidebar(): Child {
    const search = label({ className: 'plugin-search db-filter' }, icon(Search, 16), input({
      type: 'search', placeholder: kind === 'redis' ? 'กรอง key ที่โหลดแล้ว' : 'ค้นหา', value: filter,
      onInput: (event: Event) => { filter = (event.currentTarget as HTMLInputElement).value; paint() },
    }))
    if (kind === 'postgres') {
      const schemas = [...new Set(pgTables.map((item) => item.schema))]
      return [search, schemas.map((schema) => div({ className: 'db-group' }, small(schema),
        pgTables.filter((item) => item.schema === schema && (item.schema + '.' + item.name).includes(needle()))
          .map((item) => sideItem(item.schema + '.' + item.name, '~' + item.rows.toLocaleString('th-TH'), Table2,
            () => void run(() => { mode = 'data'; return openTable(item.schema + '.' + item.name) }))),
      ))]
    }
    if (kind === 'redis') return [
      form({ className: 'db-scan', onSubmit: (event: Event) => { event.preventDefault(); void run(() => scan(true)) } },
        input({ value: pattern, 'aria-label': 'Pattern', placeholder: 'เช่น senizens:*', onInput: (event: Event) => { pattern = (event.currentTarget as HTMLInputElement).value } }),
        button({ type: 'submit', className: 'chip' }, 'SCAN')),
      search,
      keys.filter((item) => item.key.toLowerCase().includes(needle())).map((item) =>
        sideItem(item.key, item.type + ' · ' + ttlText(item.ttl), KeyRound, () => void run(() => openKey(item.key)))),
      cursor !== '0' && button({ type: 'button', className: 'chip db-more', onClick: () => void run(() => scan(false)) }, 'โหลดเพิ่ม'),
    ]
    return [search, collections.filter((item) => item.name.toLowerCase().includes(needle())).map((item) =>
      sideItem(item.name, item.count.toLocaleString('th-TH') + ' รายการ', kind === 'mongo' ? Leaf : Boxes,
        () => void run(() => openCollection(item.name)), item.private ? span({ className: 'db-lock', title: 'ความจำส่วนตัว (ปิดบังเนื้อหา)' }, icon(Lock, 12)) : null))]
  }

  function postgresMain(): Child {
    const current = pgTables.find((item) => item.schema + '.' + item.name === selected)
    return [
      div({ className: 'plugin-tabs db-tabs', role: 'tablist' },
        action('plugin-tab' + (mode === 'data' ? ' active' : ''), 'ข้อมูลในตาราง', () => { mode = 'data'; paint() }, icon(Table2, 15), 'ข้อมูล'),
        raw && action('plugin-tab' + (mode === 'sql' ? ' active' : ''), 'SQL console', () => { mode = 'sql'; paint() }, icon(Play, 15), 'SQL')),
      mode === 'sql' ? [
        form({ className: 'db-sql', onSubmit: (event: Event) => { event.preventDefault(); void run(runSql) } },
          textarea({
            value: sql, rows: 6, spellcheck: false, 'aria-label': 'SQL', placeholder: 'SELECT * FROM attendance.punches LIMIT 50',
            onInput: (event: Event) => { sql = (event.currentTarget as HTMLTextAreaElement).value },
            onKeyDown: (event: KeyboardEvent) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void run(runSql) }
            },
          }),
          div({ className: 'db-sql-bar' },
            small('อ่านอย่างเดียว · role จำกัดสิทธิ์ · หมดเวลา 5 วินาที · สูงสุด 500 แถว · Ctrl+Enter เพื่อรัน'),
            button({ type: 'submit', className: 'plugin-primary', disabled: busy || !sql.trim() }, icon(Play, 14), ' รัน'))),
        result && [
          toolbar(small({ className: 'db-meta' }, result.rows.length.toLocaleString('th-TH') + ' แถว · ' + result.ms + ' ms' + (result.truncated ? ' · แสดง 500 แถวแรก' : ''))),
          show(fromGrid(result)),
        ],
      ] : current && page ? [
        div({ className: 'db-columns' }, current.columns.map((column) =>
          span({ className: 'db-column' + (column.masked ? ' masked' : '') }, column.masked && icon(Lock, 11), column.name, small(column.type)))),
        toolbar(pager(page.offset, page.limit, page.total, (offset) => void run(() => openTable(selected, offset)))),
        show(fromGrid(page)),
      ] : p({ className: 'empty db-hint' }, 'เลือกตารางทางซ้ายเพื่อดูข้อมูล หรือเปิดแท็บ SQL'),
    ]
  }

  function collectionMain(): Child {
    const current = collections.find((item) => item.name === selected)
    if (!current || !docs) return p({ className: 'empty db-hint' }, 'เลือก collection ทางซ้ายเพื่อดูข้อมูล')
    return [
      (raw || kind === 'mongo') && form({ className: 'db-where', onSubmit: (event: Event) => { event.preventDefault(); void run(() => openCollection(selected)) } },
        input({
          value: where, 'aria-label': kind === 'mongo' ? 'Filter' : 'Where', spellcheck: false,
          placeholder: kind === 'mongo' ? 'Filter (JSON) เช่น {"_id":"runtime"}' : 'Where (JSON) เช่น {"kind":"pdf"}',
          onInput: (event: Event) => { where = (event.currentTarget as HTMLInputElement).value },
        }),
        button({ type: 'submit', className: 'chip' }, 'กรอง')),
      kind === 'chroma' && div({ className: 'db-columns' },
        span({ className: 'db-column' }, 'dimension', small(String(current.dimension ?? '-'))),
        current.private && span({ className: 'db-column masked' }, icon(Lock, 11), 'เนื้อหาความจำส่วนตัวถูกปิดบัง'),
        Object.keys(current.metadata ?? {}).length > 0 && span({ className: 'db-column' }, 'metadata', small(JSON.stringify(current.metadata)))),
      toolbar(pager(docs.offset, docs.limit, docs.total, (offset) => void run(() => openCollection(selected, offset)))),
      show(kind === 'mongo' ? fromDocuments(docs.documents ?? []) : fromRecords(docs.records ?? [])),
    ]
  }

  function redisMain(): Child {
    if (!key) return p({ className: 'empty db-hint' }, 'เลือก key ทางซ้ายเพื่อดูค่า')
    const body = key.masked ? p({ className: 'db-masked-block' }, icon(Lock, 15), ' ค่านี้เป็นข้อมูล Session หรือข้อมูลลับ จึงถูกปิดบัง')
      : [toolbar(), show(fromRedis(key.type, key.value))]
    return [
      div({ className: 'db-columns' },
        span({ className: 'db-column' }, 'type', small(key.type)),
        span({ className: 'db-column' }, 'TTL', small(ttlText(key.ttl))),
        key.length !== undefined && span({ className: 'db-column' }, 'length', small(key.length.toLocaleString('th-TH')))),
      body,
    ]
  }

  function paint() {
    const chips = Object.entries(server).filter(([, value]) => value !== undefined && value !== null)
    render('#app', div(
      { className: 'admin-page db-page' },
      div({ className: 'admin-header' }, brand(), div({ className: 'admin-actions' },
        action('chip', 'กลับ Plugins', () => { location.href = pluginsHref }, icon(Puzzle, 17), 'Plugins'),
        action('chip', 'เปิด AI Agent', () => { location.href = '/' }, icon(MessageSquareText, 17), 'AI Agent'),
        action('chip', 'ออกจากระบบ', () => void signOut(), icon(LogOut, 17), 'ออกจากระบบ'))),
      div({ className: 'admin-heading db-heading' }, span({ className: 'auth-icon db-icon ' + kind }, icon(meta.symbol, 24)),
        div(h1(meta.name + ' UI'), p((raw ? meta.note : 'อ่านข้อมูลที่อนุญาตตามสิทธิ์เท่านั้น') + ' · อ่านอย่างเดียว · ' + user.name)),
        action('square db-refresh', 'โหลดใหม่', () => void run(async () => {
          await load()
          if (kind === 'postgres' && selected && mode === 'data') await openTable(selected, page?.offset ?? 0)
          if ((kind === 'mongo' || kind === 'chroma') && selected) await openCollection(selected, docs?.offset ?? 0)
          if (kind === 'redis' && selected) await openKey(selected).catch(() => { key = undefined })
        }), icon(RefreshCw, 17))),
      chips.length > 0 && div({ className: 'db-server' }, chips.map(([name, value]) => span({ className: 'db-chip' }, name, strong(String(value))))),
      error && p({ className: 'db-error', role: 'alert' }, error),
      div({ className: 'db-explorer' + (busy ? ' busy' : '') },
        div({ className: 'db-side' }, h2(kind === 'postgres' ? 'ตาราง' : kind === 'redis' ? 'Keys' : 'Collections'), sidebar()),
        div({ className: 'db-main' }, selected && h2({ className: 'db-title' }, selected),
          kind === 'postgres' ? postgresMain() : kind === 'redis' ? redisMain() : collectionMain())),
    ))
  }

  paint()
  await run(load)
}
