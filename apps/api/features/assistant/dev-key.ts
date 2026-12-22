import { readFileSync, unwatchFile, watchFile } from 'node:fs'
import { parseEnv } from 'node:util'
import { connectAssistant, type Assistant } from './service.ts'
import type { OpenAITransport } from './openai.ts'

// The dev watcher inherits the original .env from npm, even after a TS restart.
export function watchDevKey(assistant: Assistant, file: string, env = process.env, run?: OpenAITransport) {
  function settings(source: NodeJS.Dict<string>) {
    return { OPENAI_API_KEY: source.OPENAI_API_KEY?.trim(), OPENAI_MODEL: source.OPENAI_MODEL, OPENAI_URI: source.OPENAI_URI }
  }
  function readSettings() {
    try {
      return settings(parseEnv(readFileSync(file, 'utf8')))
    } catch {
      return settings({})
    }
  }
  const inherited = settings(env)
  let previous = JSON.stringify(inherited)
  const initial = readSettings()
  if (Object.entries(inherited).some(([name, value]) => value !== undefined && value !== initial[name as keyof typeof initial])) return
  function update(config: ReturnType<typeof settings>) {
    const signature = JSON.stringify(config)
    if (signature === previous) return
    previous = signature
    const next = connectAssistant(config, run)
    assistant.chat = next.chat
    assistant.keyIssue = next.keyIssue
  }
  update(initial)
  const reload = () => update(readSettings())
  watchFile(file, { interval: 1000, persistent: false }, reload)
  return () => unwatchFile(file, reload)
}
