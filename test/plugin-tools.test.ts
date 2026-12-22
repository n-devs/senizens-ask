import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { app } from '../apps/api/server.ts'
import { profile } from '../apps/api/features/auth/policy.ts'
import type { AuthService } from '../apps/api/features/auth/service.ts'
import { memoryPlugins } from '../apps/api/features/plugins/service.ts'
import { pluginTools, registeredTools } from '../apps/api/features/plugins/agent.ts'
import { openai, zaiBase } from '../apps/api/features/assistant/openai.ts'
import type { Explorers } from '../apps/api/features/databases/routes.ts'
import type { KnowledgeStore } from '../apps/api/features/knowledge/store.ts'
import type { Role } from '../packages/contracts/auth.ts'
import { pluginManifests, type PluginId } from '../packages/contracts/plugins.ts'
import { defaults } from '../packages/contracts/config.ts'
import { loadDataset } from '../packages/attendance/workbooks.ts'

const db = loadDataset('docs')
const month = db.catalog.months.at(-1)!
const [employee, employeeRecord] = [...db.employees][0]
const other = [...db.employees.keys()].find(id => id !== employee)!
const make = (role: Role) => profile({
  _id: role, username: role, name: role, role, active: true, revision: 'v1', passwordHash: 'test-only',
  ...(role === 'employee' ? { employee, department: employeeRecord.department } : {}),
})
const root = make('superadmin')
const staff = make('employee')
const hr = make('hr')
const authFor = (current: () => ReturnType<typeof make>): AuthService => ({
  authenticate: async () => current(), login: async () => null, logout: async () => {},
  list: async () => [root, hr, staff], save: async () => null, close: async () => {},
})
const configKey = 'senizens:demo:config:v1'
const privateKey = 'senizens:demo:auth:v1:session:private-key'

function fakeStores() {
  const calls: string[] = []
  const tables = [{ schema: 'attendance', name: 'imports', rows: 1, columns: [{ name: 'batch_id', type: 'text', masked: false }] }]
  const databases = {
    postgres: {
      overview: async () => ({ server: { version: '16', database: 'demo', size: '1 MB' }, tables }),
      rows: async () => { calls.push('pg.rows'); return { columns: ['batch_id', 'passwordHash', 'email'], rows: [['batch-a', 'hidden-secret', 'root@example.test']], limit: 1, offset: 0, total: 1 } },
      query: async () => { throw new Error('Must not execute unrestricted SQL') }, close: async () => {},
    },
    mongo: {
      overview: async () => ({ server: { version: '7', database: 'demo' }, collections: [{ name: 'app_config', count: 1 }] }),
      documents: async (_collection: string, filter: unknown) => {
        calls.push('mongo.documents'); assert.match(JSON.stringify(filter), /runtime|policy:/)
        return { documents: [{ _id: 'runtime', aiChat: true, passwordHash: 'hidden-secret' }], total: 1, limit: 1, offset: 0 }
      }, close: async () => {},
    },
    redis: {
      overview: async () => ({ server: { version: '7', keys: 2 } }),
      scan: async () => ({ cursor: '0', keys: [{ key: configKey, type: 'string', ttl: 1000 }, { key: privateKey, type: 'string', ttl: 1000 }] }),
      value: async (key: string) => {
        calls.push('redis.value'); assert.equal(key, configKey)
        return { key, type: 'string', ttl: 1000, value: { aiChat: true, apiKey: 'hidden-secret' } }
      }, close: async () => {},
    },
    chroma: {
      overview: async () => ({ server: { version: '1' }, collections: [{ name: 'agent-memory-private', private: true, count: 4 }, { name: 'senizens_knowledge_chunks_v1', private: false, count: 2 }] }),
      records: async (_collection: string, where: unknown) => {
        calls.push('chroma.records'); assert.deepEqual(where, { role_superadmin: true })
        return { records: [
          { document: 'authorized-example', metadata: { role_superadmin: true, title: 'Policy', filename: 'policy.md' } },
          { document: 'hidden-secret', metadata: { role_superadmin: false } },
        ], offset: 0, limit: 10 }
      }, close: async () => {},
    },
  } as unknown as Explorers
  const knowledge = {
    list: async () => [
      { id: 'visible', title: 'Policy', filename: 'policy.md', kind: 'text', chunks: 1, audience: ['superadmin', 'hr'] },
      { id: 'hidden', title: 'hidden-secret', filename: 'hidden.md', audience: ['employee'] },
    ],
    search: async (_query: string, role: Role) => {
      calls.push('search:' + role)
      return [{ doc: 'visible', title: 'Policy', filename: 'policy.md', chunk: 0, text: 'authorized-example', score: 0.9 }]
    },
  } as unknown as KnowledgeStore
  return { databases, knowledge, calls }
}

test('every plugin advertises exactly its registered callable tools, without missing or duplicate names', () => {
  const names = registeredTools.map(tool => tool.definition.name)
  assert.equal(names.length, new Set(names).size)
  for (const plugin of pluginManifests) {
    const expected = registeredTools.filter(tool => tool.plugin === plugin.id).map(tool => tool.definition.name)
    assert.ok(expected.length > 0, plugin.id)
    assert.deepEqual(plugin.capabilities.filter(item => item.kind === 'tool').map(item => item.name).sort(), expected.sort())
  }
})

test('database tools reuse the explorers, limit data and deny access to private values', async () => {
  const fake = fakeStores(), plugins = memoryPlugins()
  const auth = authFor(() => root)
  const mount = (id: PluginId) => pluginTools(plugins, auth, async () => db, async () => defaults, root, 'synthetic', id, fake)
  const pg = await mount('postgres-ui')
  assert.equal(pg.definitions?.length, 3)
  assert.match(JSON.stringify(await pg.execute('postgres_list_tables', '{}')), /imports/)
  assert.match(JSON.stringify(await pg.execute('postgres_describe_table', '{"schema":"attendance","table":"imports"}')), /batch_id/)
  assert.deepEqual(await pg.execute('postgres_query', '{"schema":"attendance","table":"employees"}'), { error: 'Access denied: use the scoped application plugin or the human database UI' })
  assert.deepEqual(await pg.execute('postgres_query', '{"schema":"attendance","table":"imports","sql":"DELETE"}'), { error: 'Invalid tool arguments' })
  assert.doesNotMatch(JSON.stringify(await pg.execute('postgres_query', '{"schema":"attendance","table":"imports"}')), /hidden-secret|root@example/)
  assert.equal(pg.cards.at(-1)?.kind, 'table')
  const mongo = await mount('mongodb-ui')
  assert.match(JSON.stringify(await mongo.execute('mongodb_list_collections', '{}')), /app_config/)
  assert.match(JSON.stringify(await mongo.execute('mongodb_find', '{"collection":"app_config"}')), /aiChat/)
  assert.deepEqual(await mongo.execute('mongodb_count', '{"collection":"app_config"}'), { collection: 'app_config', count: 1 })
  assert.match(JSON.stringify(await mongo.execute('mongodb_count', '{"collection":"app_config","filter":"{\\"passwordHash\\":\\"test\\"}"}')), /restricted|Invalid/)
  const redis = await mount('redis-ui')
  assert.match(JSON.stringify(await redis.execute('redis_info', '{}')), /version/)
  assert.doesNotMatch(JSON.stringify(await redis.execute('redis_scan_keys', '{}')), /private-key/)
  assert.match(JSON.stringify(await redis.execute('redis_get_value', JSON.stringify({ key: configKey }))), /aiChat/)
  assert.equal((await redis.execute('redis_get_ttl', JSON.stringify({ key: configKey })) as { ttl: number }).ttl, 1000)
  assert.match(JSON.stringify(await redis.execute('redis_get_value', JSON.stringify({ key: privateKey }))), /Access denied/)
  const chroma = await mount('chromadb-ui')
  assert.doesNotMatch(JSON.stringify(await chroma.execute('chroma_list_collections', '{}')), /agent-memory-private/)
  assert.doesNotMatch(JSON.stringify(await chroma.execute('chroma_get_documents', '{"collection":"senizens_knowledge_chunks_v1"}')), /hidden-secret/)
  assert.match(JSON.stringify(await chroma.execute('chroma_get_documents', '{"collection":"agent-memory-private"}')), /Access denied/)
  assert.match(JSON.stringify(await chroma.execute('chroma_search', '{"query":"policy"}')), /authorized-example/)
  assert.deepEqual(fake.calls, ['pg.rows', 'mongo.documents', 'mongo.documents', 'redis.value', 'redis.value', 'chroma.records', 'search:superadmin'])
})

test('knowledge and attendance tools use the live role and cannot bypass disabled plugins', async () => {
  let current = staff
  const plugins = memoryPlugins(), auth = authFor(() => current), fake = fakeStores()
  const mount = (selected?: PluginId) => pluginTools(plugins, auth, async () => db, async () => defaults, current, 'synthetic', selected,
    { ...fake, context: { month, ...(current.role === 'employee' ? { employee, department: employeeRecord.department } : {}) } })
  const attendance = await mount()
  assert.deepEqual(attendance.definitions?.map(tool => tool.name), ['time_attendance_scope', 'time_attendance_summary', 'time_attendance_daily', 'time_attendance_exceptions', 'time_attendance_employee'])
  assert.match(JSON.stringify(await attendance.execute('time_attendance_scope', '{}')), new RegExp(employee))
  assert.match(JSON.stringify(await attendance.execute('time_attendance_summary', JSON.stringify({ month }))), /total|statuses|late/)
  assert.doesNotMatch(JSON.stringify(await attendance.execute('time_attendance_daily', JSON.stringify({ month }))), new RegExp(other))
  await plugins.update(staff, 'time-attendance', 'disable')
  assert.deepEqual(await attendance.execute('time_attendance_scope', '{}'), { error: 'Plugin disabled' })
  await plugins.update(staff, 'time-attendance', 'enable')
  current = hr
  const knowledge = await mount('knowledge-base')
  assert.doesNotMatch(JSON.stringify(await knowledge.execute('knowledge_list_documents', '{}')), /hidden-secret/)
  assert.match(JSON.stringify(await knowledge.execute('knowledge_search', '{"query":"policy"}')), /authorized-example/)
  assert.deepEqual(fake.calls, ['search:hr'])
  assert.equal((await mount('postgres-ui')).definitions?.length, 0)
  current = root
  assert.deepEqual(await knowledge.execute('knowledge_search', '{"query":"policy"}'), { error: 'Access denied' })
})

test('real chat route mounts selected database tools and executes provider function calls with no private values', async t => {
  const fake = fakeStores(), plugins = memoryPlugins()
  let rounds = 0
  const chat = openai('example.secret', 'glm-test', async (_, init) => {
    const body = JSON.parse(String(init?.body))
    rounds++
    assert.deepEqual(body.tools.map((tool: { function: { name: string } }) => tool.function.name),
      ['redis_info', 'redis_scan_keys', 'redis_get_value', 'redis_get_ttl'])
    if (rounds === 1) return Response.json({ choices: [{ message: { content: null, tool_calls: [
      { id: 'test', type: 'function', function: { name: 'redis_scan_keys', arguments: '{}' } },
    ] } }] })
    assert.doesNotMatch(JSON.stringify(body.messages), /private-key|hidden-secret/)
    assert.match(JSON.stringify(body.messages), /config:v1/)
    return Response.json({ choices: [{ message: { content: '{"title":"Redis","summary":"Cache ready","cards":[],"suggestions":[]}' } }] })
  }, zaiBase)
  const server = app(db, 'dist', async () => defaults, { chat, knowledge: fake.knowledge }, undefined, undefined, authFor(() => root), false, undefined, plugins, fake.databases)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port + '/api/ask'
  const send = () => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Inspect cache', context: { month }, plugin: 'redis-ui' }) })
  const res = await send(); assert.equal(res.status, 200)
  const result = await res.json(); assert.equal(result.summary, 'Cache ready'); assert.equal(result.cards[0].kind, 'table')
  assert.equal(rounds, 2)
  await plugins.update(root, 'redis-ui', 'disable')
  assert.equal((await send()).status, 403); assert.equal(rounds, 2)
})


test('delegated plugin grants expose scoped endpoints and tools, never raw data or privileged writes', async t => {
  let current = root
  const fake = fakeStores(), plugins = memoryPlugins(), auth = authFor(() => current)
  const server = app(db, 'dist', async () => defaults, { knowledge: fake.knowledge }, undefined, undefined,
    auth, false, undefined, plugins, fake.databases)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  const get = (path: string) => fetch(base + path)
  const post = (path: string, body: object) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const granted = ['account-manager', 'system-settings', 'postgres-ui', 'mongodb-ui', 'redis-ui', 'chromadb-ui', 'knowledge-base'] as const
  for (const id of granted) assert.equal((await post('plugins/policy', { id, roles: ['superadmin', 'employee'] })).status, 200)
  current = staff
  const catalog = await (await get('plugins')).json()
  assert.ok(granted.every(id => catalog.plugins.some((item: { id: string; enabled: boolean }) => item.id === id && item.enabled)))
  assert.deepEqual((await (await get('admin/users')).json()).users.map((item: { id: string }) => item.id), [staff.id])
  assert.equal((await post('admin/users', {})).status, 403)
  const settings = await (await get('system/config')).json()
  assert.equal(settings.writable, false)
  assert.equal((await post('system/config', { key: 'aiChat', value: false })).status, 403)
  assert.equal((await get('db/postgres')).status, 200)
  const pg = await (await post('db/postgres/rows', { schema: 'attendance', table: 'imports' })).json()
  assert.deepEqual(pg.columns, ['batch_id'])
  assert.doesNotMatch(JSON.stringify(pg), /hidden-secret|root@example/)
  assert.equal((await post('db/postgres/query', { sql: 'SELECT 1' })).status, 403)
  assert.equal((await post('db/postgres/rows', { schema: 'attendance', table: 'employees' })).status, 403)
  const mongo = await (await post('db/mongo/find', { collection: 'app_config' })).json()
  assert.doesNotMatch(JSON.stringify(mongo), /hidden-secret/)
  assert.equal((await post('db/mongo/find', { collection: 'users' })).status, 403)
  const redis = await (await post('db/redis/scan', {})).json()
  assert.doesNotMatch(JSON.stringify(redis), /private-key/)
  assert.equal((await post('db/redis/key', { key: privateKey })).status, 403)
  const chroma = await (await get('db/chroma')).json()
  assert.doesNotMatch(JSON.stringify(chroma), /agent-memory-private/)
  assert.equal((await post('db/chroma/records', { collection: 'agent-memory-private' })).status, 403)
  const docs = await (await get('knowledge')).json()
  assert.deepEqual(docs.documents.map((doc: { id: string }) => doc.id), ['hidden'])
  assert.equal((await post('knowledge/search', { query: 'policy', role: 'superadmin' })).status, 403)
  assert.equal((await post('knowledge/delete', { id: 'a'.repeat(24) })).status, 403)
  const tools = await pluginTools(plugins, auth, async () => db, async () => defaults, staff, 'synthetic', undefined, fake)
  assert.ok(tools.definitions?.some(tool => tool.name === 'postgres_query'))
  assert.equal(tools.definitions?.some(tool => tool.name === 'account_prepare'), false)
  assert.equal((await tools.execute('account_summary', '{}') as { total: number }).total, 1)
  assert.equal((await tools.execute('account_search', '{"query":"hr"}') as { matched: number }).matched, 0)
  assert.equal((await post('ask', { question: 'Redis info', context: { month }, plugin: 'redis-ui' })).status, 200)
  assert.equal((await post('plugins/policy', { id: 'redis-ui', roles: ['employee'] })).status, 403)
  current = root
  assert.equal((await post('plugins/policy', { id: 'redis-ui', roles: ['superadmin'] })).status, 200)
  current = staff
  assert.equal((await get('db/redis')).status, 403)
  assert.deepEqual(await tools.execute('redis_info', '{}'), { error: 'Plugin disabled' })
  current = root
  // The removed OT Analyst plugin is rejected outright, and administrators
  // now hold no OT scope, so the catalog carries months only.
  assert.equal((await post('plugins/policy', { id: 'attendance-analyst', roles: ['superadmin'] })).status, 400)
  assert.equal((await post('ask', { question: 'OT', context: { month }, plugin: 'attendance-analyst', preview: true })).status, 403)
  const rootCatalog = await (await get('catalog')).json()
  assert.deepEqual(rootCatalog.departments, [])
  assert.ok(rootCatalog.months.length > 0)
})
