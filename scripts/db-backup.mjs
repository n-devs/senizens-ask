// Package the compose volumes (PostgreSQL, MongoDB, Redis, ChromaDB) into
// backups/ so the whole stack — accounts, policies, skills, agent memory and
// attendance data — can be restored on this or another machine.
//
//   npm run db:backup                        # default project: the-senizens-2-demo
//   npm run db:backup -- --project senizens-prod
//
// Stop the stack first for a consistent backup: docker compose stop
import { execFileSync, execSync } from 'node:child_process'
import { mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const project = process.argv.includes('--project') ? process.argv[process.argv.indexOf('--project') + 1] : 'the-senizens-2-demo'
const live = execSync(`docker compose -p ${project} ps -q 2>nul`, { shell: true }).toString().trim()
if (live && !process.argv.includes('--allow-live')) {
  console.error('The stack "' + project + '" is still running. Stop it first for a consistent copy:')
  console.error('  docker compose -p ' + project + ' stop   (or pass --allow-live for a risky live backup)')
  process.exit(1)
}
const listed = execSync(`docker volume ls --filter label=com.docker.compose.project=${project} --format "{{.Name}}"`).toString().trim().split(/\r?\n/).filter(Boolean)
if (!listed.length) throw new Error('No compose volumes found for project "' + project + '"')

const outDir = resolve('backups')
mkdirSync(outDir, { recursive: true })
const manifest = { project, created: new Date().toISOString(), volumes: [] }
for (const volume of listed) {
  const friendly = volume.replace(/^.*?_/, '')
  const file = friendly + '.tar.gz'
  const target = join(outDir, file)
  if (existsSync(target)) rmSync(target)
  console.log('Packing ' + volume + ' -> backups/' + file)
  execFileSync('docker', ['run', '--rm', '-v', volume + ':/data:ro', '-v', outDir + ':/backup', 'alpine',
    'tar', 'czf', '/backup/' + file, '-C', '/data', '.'])
  manifest.volumes.push({ friendly, volume, file })
}
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
console.log('Done. Copy the whole backups/ folder to the other machine and run: npm run db:restore -- --project <name>')
