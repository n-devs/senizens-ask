import { readFileSync, readSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { connectAssistant } from '../apps/api/features/assistant/service.ts'

const file = new URL('../.env', import.meta.url)

function promptKey() {
  if (!process.stdin.isTTY) throw new Error('Run setup in an interactive terminal.')
  console.log('Paste your Singapore Pay-as-you-go key (hidden), then press Enter.')
  console.log('One billable test will run before saving QWEN_API_KEY to the project .env.')
  // Avoid echo, line history and outstanding asynchronous console reads on Windows.
  const byte = Buffer.alloc(1)
  let value = ''
  process.stdin.setRawMode(true)
  try {
    while (readSync(process.stdin.fd, byte, 0, 1, null)) {
      const code = byte[0]
      if (code === 3 || code === 4 || code === 27) break
      if (code === 13 || code === 10) return value.trim()
      if (code === 8 || code === 127) value = value.slice(0, -1)
      else value += String.fromCharCode(code)
    }
    throw new Error('Cancelled. No changes made.')
  } finally {
    process.stdin.setRawMode(false)
  }
}

export function replaceKey(text, key) {
  const line = /^[ \t]*(?:export[ \t]+)?QWEN_API_KEY[ \t]*=[^\r\n]*/gm
  const [current, duplicate] = text.match(line) ?? []
  if (!current || duplicate || !/^sk-[A-Za-z0-9._-]+$/.test(key) || key.startsWith('sk-sp-'))
    throw new Error('Check the key and make sure .env has exactly one QWEN_API_KEY line.')
  const updated = text.replace(line, () => 'QWEN_API_KEY=' + key)
  if (parseEnv(updated).QWEN_API_KEY !== key) throw new Error('Invalid .env format.')
  return updated
}

// One explicit, billable smoke test. Do not load attendance, config or memories.
async function run(setup) {
  const original = setup ? readFileSync(file, 'utf8') : undefined
  const key = setup ? promptKey() : process.env.QWEN_API_KEY
  const { chat, keyIssue } = connectAssistant({ QWEN_API_KEY: key, QWEN_MODEL: process.env.QWEN_MODEL })
  if (!chat) throw new Error(keyIssue + '. Set a Singapore Pay-as-you-go key. No request sent.')
  const updated = setup ? replaceKey(original, key) : undefined
  try {
    await chat('ตอบเพียงคำว่า OK', null, [])
  } catch {
    throw new Error(chat.status() + '. Check connectivity, region, billing and model permissions.')
  }
  console.log('[qwen] Received a reply from QwenCloud Singapore via @qwencloud/qwencloud-cli.')
  if (setup) {
    if (readFileSync(file, 'utf8') !== original) throw new Error('.env changed during setup. Please retry.')
    writeFileSync(file, updated)
    console.log('[qwen] Saved QWEN_API_KEY in the project .env. Refresh the chat page.')
  }
}

if (import.meta.main) {
  try {
    await run(process.argv.includes('--setup'))
  } catch (error) {
    console.error('[qwen]', error.code ? 'Setup failed. Check the project .env and terminal.' : error.message)
    process.exitCode = 1
  }
}
