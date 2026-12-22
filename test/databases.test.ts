import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { app } from '../apps/api/server.ts'
import { checkFilter, checkSql, masked, redact } from '../apps/api/features/databases/safety.ts'
import { chromaExplorer, privateCollection } from '../apps/api/features/databases/stores.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import { memoryPlugins } from '../apps/api/features/plugins/service.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import type { Explorers } from '../apps/api/features/databases/routes.ts'
import type { Role, UserProfile } from '../packages/contracts/auth.ts'
import { defaults } from '../packages/contracts/config.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'

const make = (id: string, role: Role) => profile({
  _id: id, username: id, name: id, role, active: true, revision: 'v1', passwordHash: 'test-only',
})

test('the SQL console accepts one read statement and rejects escapes before reaching PostgreSQL', () => {
  assert.equal(checkSql('  select * from attendance.punches;  '), 'select * from attendance.punches')
  assert.equal(checkSql("WITH t AS (SELECT 1) SELECT ';' FROM t -- note"), "WITH t AS (SELECT 1) SELECT ';' FROM t -- note")
  assert.equal(checkSql('explain select 1'), 'explain select 1')
  for (const [sql, reason] of [
    ['', /พิมพ์ SQL/], ['delete from attendance.sources', /อ่านได้อย่างเดียว/], ['update x set y = 1', /อ่านได้อย่างเดียว/],
    ['select 1; drop table x', /ครั้งละหนึ่งคำสั่ง/], ["copy (select 1) to program 'id'", /อ่านได้อย่างเดียว/],
    ["select pg_read_file('/etc/passwd')", /ไม่อนุญาต/], ["select set_config('role', 'senizens', true)", /ไม่อนุญาต/],
    ['select pg_sleep(60)', /ไม่อนุญาต/], ['explain analyze delete from x', /EXPLAIN ANALYZE/], ['x'.repeat(4001), /4,000/],
  ] as const) assert.throws(() => checkSql(sql), reason, sql.slice(0, 40))
})

test('MongoDB filters are JSON objects without server-side JavaScript', () => {
  assert.deepEqual(checkFilter('{"_id":"runtime"}'), { _id: 'runtime' })
  assert.deepEqual(checkFilter(''), {})
  for (const filter of ['[1]', 'not json', '{"$where":"1"}', '{"a":{"$elemMatch":{"$function":{}}}}', '{"$expr":{"$accumulator":{}}}'])
    assert.throws(() => checkFilter(filter), /JSON object|ไม่อนุญาต/, filter)
})

test('password hashes, sessions, tokens and private agent memory never reach the explorer UI', async () => {
  assert.deepEqual(redact({ user: { name: 'a', passwordHash: 'x', sessions: [1], nested: [{ apiKey: 'k' }] } }),
    { user: { name: 'a', passwordHash: masked, sessions: masked, nested: [{ apiKey: masked }] } })
  assert.equal(privateCollection('agent-memory-' + 'a'.repeat(40)), true)
  assert.equal(privateCollection('senizens_chat_lexical_v1'), true)
  assert.equal(privateCollection('senizens_knowledge_chunks_v1'), false)
  const chroma = chromaExplorer('http://127.0.0.1:8010', async (url) => {
    const path = new URL(String(url)).pathname
    if (path.endsWith('/collections')) return Response.json([{ id: 'm1', name: 'agent-memory-' + 'a'.repeat(40), metadata: null }])
    if (path.endsWith('/count')) return Response.json(1)
    return Response.json({ ids: ['x'], documents: ['{"question":"เรื่องส่วนตัว"}'], metadatas: [{ owner: 'a', token: 't' }] })
  })
  const { records } = await chroma.records('agent-memory-' + 'a'.repeat(40), '', 20, 0)
  assert.doesNotMatch(JSON.stringify(records), /เรื่องส่วนตัว|"t"/)
})

test('only a Super Admin with the matching plugin enabled can use a database explorer', async (t) => {
  let requester: UserProfile = make('root', 'superadmin')
  const auth = {
    authenticate: async () => requester, login: async () => null, logout: async () => {},
    list: async () => [], save: async () => undefined, close: async () => {},
  } as unknown as AuthService
  const calls: string[] = []
  const explorers: Explorers = {
    redis: {
      overview: async () => { calls.push('overview'); return { server: { version: '7' } } },
      scan: async () => ({ keys: [], cursor: '0' }), value: async () => ({}), close: async () => {},
    } as unknown as Explorers['redis'],
  }
  const plugins = memoryPlugins()
  const server = app(loadDataset('docs'), 'dist', async () => defaults, {}, undefined, undefined, auth, false, undefined, plugins, explorers)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  const catalog = await (await fetch(base + 'plugins')).json()
  assert.deepEqual(catalog.plugins.filter((plugin: { category: string }) => plugin.category === 'ฐานข้อมูล').map((plugin: { id: string }) => plugin.id),
    ['postgres-ui', 'mongodb-ui', 'redis-ui', 'chromadb-ui'])
  assert.equal((await fetch(base + 'db/redis')).status, 200)
  assert.equal((await fetch(base + 'db/mongo')).status, 503)
  assert.equal((await fetch(base + 'db/unknown')).status, 404)
  await fetch(base + 'plugins/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'redis-ui', action: 'disable' }) })
  assert.equal((await fetch(base + 'db/redis')).status, 403)
  for (const role of ['admin', 'executive', 'hr', 'manager', 'employee'] as const) {
    requester = make(role, role)
    assert.equal((await fetch(base + 'db/redis')).status, 403, role)
    assert.equal((await fetch(base + 'db/postgres/query', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql: 'select 1' }),
    })).status, 403, role)
  }
  assert.deepEqual(calls, ['overview'])
})
