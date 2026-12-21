import { createServer } from '@elitjs/http'
import { ServerRouter, type ServerRouteContext } from '@elitjs/server'
import { createLogger } from '@elitjs/log'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Dataset } from '../../packages/attendance/model.ts'
import { registerAsk } from './features/ask/routes.ts'
import { registerAnalysis } from './features/analysis/routes.ts'
import { defaults, type AppConfig } from '../../packages/contracts/config.ts'
import { assistantHealth, type Assistant } from './features/assistant/service.ts'
import { qwenEndpoint } from './features/assistant/qwen.ts'
import type { checkConfig } from './config/health.ts'

const log = createLogger('senizens:http')
const formats: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  woff: 'font/woff',
  woff2: 'font/woff2',
  svg: 'image/svg+xml',
}

export function app(
  db: Dataset | (() => Promise<Dataset>),
  webRoot: string,
  readConfig: () => Promise<AppConfig> = async () => defaults,
  assistant: Assistant = {},
  checkStorage?: () => ReturnType<typeof checkConfig>,
  analysisFile?: string,
) {
  const router = new ServerRouter()
  const readDataset = typeof db === 'function' ? db : async () => db
  registerAsk(router, readDataset, readConfig, assistant)
  registerAnalysis(router, readDataset, analysisFile)
  if (checkStorage) {
    router.get('/api/health', async ({ res }: ServerRouteContext) => {
      const config = await checkStorage()
      const status = await assistantHealth(assistant, config)
      res.json({ config, ...status, qwenEndpoint }, config.matches ? 200 : 503)
    })
  }

  return createServer(async (req, res) => {
    const url = (req.url ?? '').split('?')[0]
    const path = url === '/' ? 'index.html' : url.slice(1)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    )
    try {
      if (url.startsWith('/api/')) {
        const start = performance.now()
        if (req.method === 'POST') {
          if (req.headers['sec-fetch-site'] === 'cross-site') {
            res.writeHead(403).end()
            return
          }
          const length = Number(req.headers['content-length'])
          if (!(length >= 0 && length <= 8192)) {
            res.writeHead(413).end()
            return
          }
          if (String(req.headers['content-type']).split(';')[0].trim().toLowerCase() !== 'application/json') {
            res.writeHead(415).end()
            return
          }
        }
        if (await router.handle(req, res)) {
          log.info('request', {
            method: req.method,
            path: url,
            status: res.statusCode,
            ms: Math.round(performance.now() - start),
          })
          return
        }
      } else if (
        req.method === 'GET' &&
        /^(index\.html|styles\.css|app\.js|logo\.svg|fonts\/[\w-]+\.woff2?)$/.test(path)
      ) {
        const file = await readFile(join(webRoot, path))
        res.writeHead(200, { 'Content-Type': formats[path.split('.').at(-1)!] }).end(file)
        return
      }
      res.writeHead(404).end()
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
      if (!missing) log.error('Could not process request')
      if (!res.headersSent) res.writeHead(missing ? 404 : 500)
      res.end()
    }
  })
}
