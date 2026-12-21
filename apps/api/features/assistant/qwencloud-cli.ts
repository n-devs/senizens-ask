import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

// Runs one `qwencloud chat create` per question. Returns the CLI's JSON envelope.
export type QwenRunner = (request: object, apiKey: string) => Promise<unknown>

const bin = join(
  dirname(createRequire(import.meta.url).resolve('@qwencloud/qwencloud-cli/package.json')),
  'dist/bin/qwencloud.js',
)
// Only what Node and the CLI need to reach the network. Database URLs and other secrets stay out.
const inherited = ['PATH', 'Path', 'SystemRoot', 'windir', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'TEMP', 'TMP', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy']
const outputLimit = 1 << 20

// Replies go to stdout, errors to stderr. Either may follow other notices, so take the last JSON object.
function envelope(text: string) {
  for (let i = text.lastIndexOf('{'); i >= 0; i = text.lastIndexOf('{', i - 1)) {
    if (i > 0 && text[i - 1] !== '\n') continue
    try {
      return JSON.parse(text.slice(i))
    } catch {}
  }
  throw new Error('Qwen CLI invalid output')
}

export function qwencloudCli(timeoutMs = 20000, configDir = join(tmpdir(), 'senizens-qwencloud')): QwenRunner {
  return (request, apiKey) =>
    new Promise((resolve, reject) => {
      const env: Record<string, string> = {
        // A separate config directory keeps the developer's own CLI login and settings out of the app.
        QWENCLOUD_CONFIG_DIR: configDir,
        QWENCLOUD_API_KEY: apiKey,
        NO_COLOR: '1',
      }
      for (const name of inherited) if (process.env[name]) env[name] = process.env[name]!
      // The key travels in the environment and the request on stdin, never in the argument list.
      const child = spawn(process.execPath, [bin, 'chat', 'create', '--request', '-', '--format', 'json'], {
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
      const output = { stdout: '', stderr: '' }
      let failure: Error | undefined
      const timer = setTimeout(() => {
        failure = Object.assign(new Error('Qwen CLI timeout'), { name: 'TimeoutError' })
        child.kill()
      }, timeoutMs)
      for (const name of ['stdout', 'stderr'] as const) {
        child[name].setEncoding('utf8')
        child[name].on('data', (chunk: string) => {
          output[name] += chunk
          if (output[name].length > outputLimit) {
            failure ??= new Error('Qwen CLI output too large')
            child.kill()
          }
        })
      }
      child.on('error', (error) => {
        failure ??= error
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (failure) return reject(failure)
        try {
          resolve(envelope(code === 0 ? output.stdout : output.stderr))
        } catch (error) {
          reject(error)
        }
      })
      child.stdin.on('error', () => {})
      child.stdin.end(JSON.stringify(request))
    })
}
