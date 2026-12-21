import { readdir, readFile } from 'node:fs/promises'
import { join, extname } from 'node:path'

const ignored = new Set(['node_modules', 'dist', '.cache', '.git', 'coverage'])
const maxLines = 1000
const run = 10
const blocks = new Map()
const problems = []
let longest = 0
let count = 0
async function inspect(folder) {
  const entries = await readdir(folder, { withFileTypes: true })
  await Promise.all(
    entries.map(async (entry) => {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) {
        if (!ignored.has(entry.name)) await inspect(path)
        return
      }
      // npm generates the lockfile. Its length follows the dependency tree, not our code.
      if (entry.name === 'package-lock.json') return
      if (!entry.isFile() || !/\.(ts|mts|js|mjs|css|html|md|json|svg|gitignore)$/.test(entry.name)) return
      const lines = (await readFile(path, 'utf8')).replace(/\r?\n$/, '').split(/\r?\n/)
      count++
      longest = Math.max(longest, lines.length)
      if (lines.length > maxLines) problems.push(path + ' exceeds 1,000 lines (' + lines.length + ')')
      if (!/\.(ts|mts|js|mjs|css)$/.test(path)) return
      const content = lines
        .map((line, i) => ({ text: line.trim(), location: path + ':' + (i + 1) }))
        .filter((row) => row.text.length > 3 && !row.text.startsWith('import '))
      for (let i = 0; i <= content.length - run; i++) {
        const key =
          extname(path) +
          content
            .slice(i, i + run)
            .map((row) => row.text)
            .join('\n')
        const first = blocks.get(key)
        if (first) {
          problems.push('Repeated code at ' + first + ' and ' + content[i].location)
          i += run - 1
        } else blocks.set(key, content[i].location)
      }
    }),
  )
}
await inspect('.')
if (problems.length) throw new Error(problems.join('\n'))
console.log(
  'Checked ' + count + ' files, longest ' + longest + ' lines. No repeated ' + run + '-line blocks.',
)
