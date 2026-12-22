import { readFileSync, readSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { connectAssistant } from '../apps/api/features/assistant/service.ts'
import { aiBase, validAIKey } from '../apps/api/features/assistant/openai.ts'

const file = new URL('../.env', import.meta.url)

function promptKey() {
  if (!process.stdin.isTTY) throw new Error('Run setup in an interactive terminal.')
  console.log('Paste your configured AI provider key (hidden), then press Enter.')
  console.log('One billable test will run before saving OPENAI_API_KEY to the project .env.')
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
  const line = /^[ \t]*(?:export[ \t]+)?OPENAI_API_KEY[ \t]*=[^\r\n]*/gm
  const [current, duplicate] = text.match(line) ?? []
  const base = aiBase(parseEnv(text).OPENAI_URI)
  if (!current || duplicate || !base || !validAIKey(key, base))
    throw new Error('Check the key and make sure .env has exactly one OPENAI_API_KEY line.')
  const updated = text.replace(line, () => 'OPENAI_API_KEY=' + key)
  if (parseEnv(updated).OPENAI_API_KEY !== key) throw new Error('Invalid .env format.')
  return updated
}

// One explicit, billable smoke test. Do not load attendance, config or memories.
async function run(setup) {
  const original = setup ? readFileSync(file, 'utf8') : undefined
  const key = setup ? promptKey() : process.env.OPENAI_API_KEY
  const { chat, keyIssue } = connectAssistant({ OPENAI_API_KEY: key, OPENAI_MODEL: process.env.OPENAI_MODEL,
    OPENAI_URI: process.env.OPENAI_URI })
  if (!chat) throw new Error(keyIssue + '. Check OPENAI_API_KEY and OPENAI_URI. No request sent.')
  const updated = setup ? replaceKey(original, key) : undefined
  try {
    await chat('ตอบเพียงคำว่า OK', null, [])
  } catch {
    throw new Error(chat.status() + '. Check connectivity, billing and model permissions.')
  }
  console.log('[openai] Received a reply from ' + (chat.provider === 'zai' ? 'Z.ai' : 'OpenAI') + ' via the openai npm SDK.')
  if (setup) {
    if (readFileSync(file, 'utf8') !== original) throw new Error('.env changed during setup. Please retry.')
    writeFileSync(file, updated)
    console.log('[openai] Saved OPENAI_API_KEY in the project .env. Refresh the chat page.')
  }
}

if (import.meta.main) {
  try {
    await run(process.argv.includes('--setup'))
  } catch (error) {
    console.error('[openai]', error.code ? 'Setup failed. Check the project .env and terminal.' : error.message)
    process.exitCode = 1
  }
}
