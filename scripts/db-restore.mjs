// Restore a backups/ folder (from db-backup.mjs) into this machine's compose
// volumes. The target stack must be down so PostgreSQL/MongoDB files are not
// overwritten while in use.
//
//   docker compose -p <project> down          # stop + remove containers
//   npm run db:restore -- backups [--project <name>]
//   docker compose -p <project> up -d         # start the stack again
import { execFileSync, execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const source = resolve(process.argv[2] ?? 'backups')
const manifestPath = join(source, 'manifest.json')
if (!existsSync(manifestPath)) throw new Error('manifest.json not found in ' + source + ' — is this a db:backup folder?')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const project = process.argv.includes('--project') ? process.argv[process.argv.indexOf('--project') + 1] : manifest.project

const live = execSync(`docker compose -p ${project} ps -q 2>nul`, { shell: true }).toString().trim()
if (live) {
  console.error('The stack "' + project + '" is running. Remove its containers first (data volumes stay):')
  console.error('  docker compose -p ' + project + ' down')
  process.exit(1)
}

for (const { friendly, volume, file } of manifest.volumes) {
  const target = project + '_' + friendly
  const path = join(source, file)
  if (!existsSync(path)) { console.error('Missing ' + path + ' — skipping ' + friendly); continue }
  // A fresh volume keeps stale PostgreSQL files from breaking the restore.
  try { execSync(`docker volume rm ${target} 2>nul`, { shell: true, stdio: 'ignore' }) } catch { /* first restore: no volume yet */ }
  execFileSync('docker', ['volume', 'create', target])
  console.log('Restoring ' + file + ' -> ' + target)
  execFileSync('docker', ['run', '--rm', '-v', target + ':/data', '-v', source + ':/backup:ro', 'alpine',
    'sh', '-c', 'cd /data && tar xzf /backup/' + file])
}
console.log('Restore complete. Start the stack:')
console.log('  docker compose -p ' + project + ' up -d   (or: docker compose -f compose.prod.yaml --env-file .env.prod up -d)')
