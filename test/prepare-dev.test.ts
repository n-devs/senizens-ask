import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parseEnv } from 'node:util'
import { prepareDev } from '../scripts/prepare-dev.ts'
import { attendanceError } from '../packages/attendance/postgres.ts'

const example = parseEnv(readFileSync('.env.example', 'utf8'))
const binding = new URL(example.DATABASE_URL!).host

test('dev starts only missing local services and seeds a new database before watching', async () => {
  const events: string[] = []
  let initialized = false
  const tools = {
    listening: async () => true,
    postgresBinding: () => events.includes('postgres') ? binding : '',
    start: (names: string[]) => { events.push(names.join(',')) },
    hasBatch: async () => {
      events.push('check')
      return initialized
    },
  }
  const seed = async () => {
    events.push('seed')
    initialized = true
  }
  await prepareDev({ ...example }, seed, tools)
  await prepareDev({ ...example }, seed, tools)
  assert.deepEqual(events, ['postgres', 'check', 'seed', 'check'])
})

test('dev does not provision custom URLs or seed when authentication fails', async () => {
  let probes = 0
  const tools = {
    postgresBinding: () => binding,
    listening: async () => true,
    start: () => assert.fail('unexpected Docker start'),
    hasBatch: async () => {
      probes++
      throw Object.assign(new Error('private'), { code: '28P01' })
    },
  }
  const seed = async () => assert.fail('unexpected seed')
  await prepareDev({ DATABASE_URL: 'postgresql://db.example.test/custom' }, seed, tools)
  assert.equal(probes, 0)
  await assert.rejects(prepareDev({ ...example }, seed, tools), { code: '28P01' })
  assert.equal(probes, 1)
})

test('dev can initialize a listening but empty Postgres while optional services are offline', async () => {
  let seeded = false
  await prepareDev({ ...example }, async () => { seeded = true }, {
    postgresBinding: () => binding,
    listening: async (port) => port !== 6380 && port !== 8010,
    start: () => { throw new Error('Docker unavailable') },
    hasBatch: async () => false,
  })
  assert.equal(seeded, true)
})

test('an unrelated listener cannot receive the project login or seed data', async () => {
  const starts: string[][] = []
  await assert.rejects(prepareDev({ ...example }, async () => assert.fail('unexpected seed'), {
    listening: async () => true,
    postgresBinding: () => '127.0.0.1:5433',
    start: (services) => { starts.push(services) },
    hasBatch: async () => assert.fail('unexpected database connection'),
  }), /Expected the project PostgreSQL container/)
  assert.deepEqual(starts, [['postgres']])
})

test('database diagnostics retain codes and never include the connection string', () => {
  const error = new Error('postgresql://demo:secret@localhost:55433/demo')
  assert.doesNotMatch(attendanceError(error), /secret/)
  assert.match(attendanceError(Object.assign(error, { code: '42P01' })), /42P01.*data:import/)
  assert.match(attendanceError(Object.assign(error, { code: '28P01' })), /28P01.*authentication/)
})
