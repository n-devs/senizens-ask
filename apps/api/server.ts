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
import type { checkConfig } from './config/health.ts'
import { authorizeRequest, registerAuth } from './features/auth/routes.ts'
import type { AuthService } from './features/auth/service.ts'
import { registerSystemSettings, type WriteConfig } from './config/routes.ts'
import { memoryPlugins, type PluginService } from './features/plugins/service.ts'
import { registerPlugins } from './features/plugins/routes.ts'
import { importKnowledge, registerKnowledge } from './features/knowledge/routes.ts'
import { maxKnowledgeBytes } from '../../packages/contracts/knowledge.ts'
import { registerTimeAttendance } from './features/time-attendance/routes.ts'
import { registerRoster } from './features/roster/routes.ts'
import type { RosterStore } from './features/roster/service.ts'
import { registerLeave } from './features/leave/routes.ts'
import type { LeaveStore } from './features/leave/service.ts'
import { registerSkills } from './features/skills/routes.ts'
import type { SkillService } from './features/skills/service.ts'
import { registerAgents } from './features/agents/routes.ts'
import type { AgentBaseService } from './features/agents/service.ts'
import { registerInstructions } from './features/instructions/routes.ts'
import type { InstructionService } from './features/instructions/service.ts'
import { registerDatabases, type Explorers } from './features/databases/routes.ts'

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
  auth?: AuthService,
  secureCookies = false,
  writeConfig?: WriteConfig,
  plugins: PluginService = memoryPlugins(),
  databases: Explorers = {},
  roster?: RosterStore,
  leave?: LeaveStore,
  skills?: SkillService,
  agents?: AgentBaseService,
  instructions?: InstructionService,
) {
  const router = new ServerRouter()
  const readDataset = typeof db === 'function' ? db : async () => db
  if (auth) registerAuth(router, auth, readDataset, secureCookies)
  if (auth) registerSystemSettings(router, readConfig, writeConfig)
  if (auth) registerPlugins(router, plugins)
  if (auth) registerKnowledge(router, assistant.knowledge)
  if (auth) registerTimeAttendance(router, readDataset)
  if (auth && roster) registerRoster(router, roster)
  if (auth && leave) registerLeave(router, leave)
  if (auth && skills) registerSkills(router, skills)
  if (auth && agents) registerAgents(router, agents)
  if (auth && instructions) registerInstructions(router, instructions)
  if (auth) registerDatabases(router, databases, assistant.knowledge)
  // Knowledge files are binary and too large for the JSON router.
  const upload = '/api/knowledge/import'
  registerAsk(router, readDataset, readConfig, assistant, !!auth, auth, plugins, databases, roster, leave, skills, agents)
  registerAnalysis(router, readDataset, analysisFile, !!auth)
  if (checkStorage) {
    router.get('/api/health', async ({ res }: ServerRouteContext) => {
      const config = await checkStorage()
      const status = await assistantHealth(assistant, config)
      res.json({ config, ...status, openaiEndpoint: assistant.chat?.endpoint ?? null,
        provider: assistant.chat?.provider ?? null, model: assistant.chat?.model ?? null }, config.matches ? 200 : 503)
    })
  }

  return createServer(async (req, res) => {
    const url = (req.url ?? '').split('?')[0]
    const path = url === '/' ? 'index.html' : url.slice(1)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    // Same-origin framing only: plugin pages open inside the chat's side-panel tabs.
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; object-src 'none'",
    )
    try {
      if (url.startsWith('/api/')) {
        const start = performance.now()
        if (req.method === 'POST') {
          if (['cross-site', 'same-site'].includes(String(req.headers['sec-fetch-site'])) ||
              req.headers.origin && ![`${secureCookies ? 'https' : 'http'}://${req.headers.host}`].includes(String(req.headers.origin))) {
            res.writeHead(403).end()
            return
          }
          const length = Number(req.headers['content-length'])
          const binary = auth && url === upload
          if (!(length >= 0 && length <= (binary ? maxKnowledgeBytes : 8192))) {
            res.writeHead(413).end()
            return
          }
          const type = String(req.headers['content-type']).split(';')[0].trim().toLowerCase()
          if (type !== (binary ? 'application/octet-stream' : 'application/json')) {
            res.writeHead(415).end()
            return
          }
        }
        if (auth && !await authorizeRequest(auth, req, res, url, plugins)) return
        if (auth && url === upload && req.method === 'POST') {
          await importKnowledge(req, res, assistant.knowledge)
          log.info('request', { method: req.method, path: url, status: res.statusCode, ms: Math.round(performance.now() - start) })
          return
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
