import { readFileSync, unwatchFile, watchFile } from 'node:fs'
import { parseEnv } from 'node:util'
import { connectAssistant, type Assistant } from './service.ts'
import type { QwenRunner } from './qwencloud-cli.ts'

// The dev watcher inherits the original .env from npm, even after a TS restart.
export function watchDevKey(assistant: Assistant, file: string, env = process.env, run?: QwenRunner) {
  function readKey() {
    try {
      return parseEnv(readFileSync(file, 'utf8')).QWEN_API_KEY?.trim()
    } catch {
      return undefined
    }
  }
  const inherited = env.QWEN_API_KEY?.trim()
  let previous = inherited
  const initial = readKey()
  if (inherited && inherited !== initial && !assistant.keyIssue) return
  function update(key: string | undefined) {
    if (key === previous) return
    previous = key
    const next = connectAssistant({ QWEN_API_KEY: key, QWEN_MODEL: env.QWEN_MODEL }, run)
    assistant.chat = next.chat
    assistant.keyIssue = next.keyIssue
  }
  update(initial)
  const reload = () => update(readKey())
  watchFile(file, { interval: 1000, persistent: false }, reload)
  return () => unwatchFile(file, reload)
}
