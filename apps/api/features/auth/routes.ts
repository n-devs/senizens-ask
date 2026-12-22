import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import type { IncomingMessage, ServerResponse } from '@elitjs/http'
import type { Dataset } from '../../../../packages/attendance/model.ts'
import { canEditUser, fullData, isAdministrator, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { scopedDataset, visibleAccounts } from './policy.ts'
import { readToken, sessionCookie, sessionSeconds, validUser, type AuthService } from './service.ts'
import type { PluginService } from '../plugins/service.ts'
import { pluginManifest, type PluginId } from '../../../../packages/contracts/plugins.ts'

const actors = new WeakMap<object, UserProfile>()
export const actor = (ctx: ServerRouteContext) => actors.get(ctx.req)
// For handlers that run outside the router (raw uploads).
export const actorOf = (req: IncomingMessage) => actors.get(req)
const cookie = (ctx: ServerRouteContext) => readToken(String(ctx.headers.cookie ?? ''))
function setCookie(ctx: ServerRouteContext, token: string, secure: boolean) {
  ctx.res.setHeader('Set-Cookie', sessionCookie + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
    (token ? sessionSeconds : 0) + (secure ? '; Secure' : ''))
}

// Authenticate before the framework parses or dispatches any protected API request.
const databases: Record<string, PluginId> = { postgres: 'postgres-ui', mongo: 'mongodb-ui', redis: 'redis-ui', chroma: 'chromadb-ui' }
// /api/db/<store>[/...] belongs to that store's explorer plugin; unknown stores get the strictest one.
function databasePlugin(url: string): PluginId | undefined {
  const match = /^\/api\/db(?:\/([^/]+))?/.exec(url)
  return match ? databases[match[1] ?? ''] ?? 'postgres-ui' : undefined
}

export async function authorizeRequest(auth: AuthService, req: IncomingMessage, res: ServerResponse, path: string, plugins?: PluginService) {
  const url = path.replace(/\/+$/, '')
  if (url === '/api/auth/login' && req.method === 'POST' || url === '/api/health') return true
  const deny = (status: number, error: string) => {
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error }))
    return false
  }
  try {
    const user = await auth.authenticate(readToken(String(req.headers.cookie ?? '')))
    if (!user) return deny(401, 'กรุณาเข้าสู่ระบบ')
    if ((url.startsWith('/api/admin/') && req.method !== 'GET' && !isAdministrator(user.role)) ||
        (url.startsWith('/api/system/') && req.method !== 'GET' && user.role !== 'superadmin') ||
        (url.startsWith('/api/skills/') && req.method !== 'GET' && !isAdministrator(user.role)) ||
        (url.startsWith('/api/agents/') && req.method !== 'GET' && user.role !== 'superadmin') ||
        (url.startsWith('/api/instructions/') && req.method !== 'GET' && user.role !== 'superadmin') ||
        (url === '/api/analysis' && !fullData(user.role)))
      return deny(403, 'ไม่มีสิทธิ์เข้าถึงข้อมูลนี้')
    if (['/api/knowledge/import', '/api/knowledge/delete'].includes(url) &&
        !isAdministrator(user.role) && !fullData(user.role)) return deny(403, 'ไม่มีสิทธิ์จัดการคลังความรู้')
    const plugin: PluginId | undefined = url.startsWith('/api/admin/') ? 'account-manager'
      : url === '/api/skills' || url.startsWith('/api/skills/') ? 'skill-system'
      : url === '/api/agents' || url.startsWith('/api/agents/') ? 'agent-system'
      : url === '/api/instructions' || url.startsWith('/api/instructions/') ? 'instructions-system'
      : url.startsWith('/api/system/') ? 'system-settings'
      : url === '/api/time-attendance' || url.startsWith('/api/time-attendance/') ? 'time-attendance'
      : url === '/api/roster' || url.startsWith('/api/roster/') ? 'roster-management'
      : url === '/api/leave' || url.startsWith('/api/leave/') ? 'leave-management'
      : url === '/api/knowledge' || url.startsWith('/api/knowledge/') ? 'knowledge-base'
      : databasePlugin(url)
    if (plugin && plugins && !await plugins.canUse(user, plugin)) return deny(403, 'Plugin ไม่ได้เปิดใช้งาน')
    // Without a plugin service, plugin APIs still need a role the plugin allows.
    if (plugin && !plugins && !pluginManifest(plugin)?.roles.includes(user.role))
      return deny(403, 'ไม่มีสิทธิ์เข้าถึงข้อมูลนี้')
    actors.set(req, user)
    return true
  } catch { return deny(503, 'ระบบตรวจสอบสิทธิ์ไม่พร้อมใช้งาน') }
}

export function registerAuth(router: ServerRouter, auth: AuthService, readDataset: () => Promise<Dataset>, secure = false) {
  router.post('/api/auth/login', async (ctx: ServerRouteContext) => {
    try {
      const result = await auth.login(ctx.body?.username, ctx.body?.password, ctx.req.socket?.remoteAddress ?? 'unknown')
      if (result === 'limited') { ctx.res.json({ error: 'ลองเข้าสู่ระบบใหม่ภายหลัง' }, 429); return }
      if (!result) { ctx.res.json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' }, 401); return }
      await auth.logout(cookie(ctx))
      setCookie(ctx, result.token, secure)
      ctx.res.json({ user: result.user })
    } catch { ctx.res.json({ error: 'ระบบเข้าสู่ระบบไม่พร้อมใช้งาน' }, 503) }
  })
  router.get('/api/auth/me', (ctx: ServerRouteContext) => { ctx.res.json({ user: actor(ctx) }) })
  router.post('/api/auth/logout', async (ctx: ServerRouteContext) => {
    try {
      await auth.logout(cookie(ctx))
      setCookie(ctx, '', secure)
      ctx.res.json({ ok: true })
    } catch { ctx.res.json({ error: 'ออกจากระบบไม่สำเร็จ' }, 503) }
  })
  router.get('/api/admin/users', async (ctx: ServerRouteContext) => {
    const requester = actor(ctx)
    if (!requester) { ctx.res.json({ error: 'ไม่มีสิทธิ์' }, 403); return }
    try {
      const [users, db] = await Promise.all([auth.list(), readDataset()])
      const scoped = isAdministrator(requester.role) ? db : scopedDataset(db, requester)
      ctx.res.json({ users: visibleAccounts(users, requester), departments: scoped.catalog.departments,
        employees: [...scoped.employees].map(([id, employee]) => ({ id, department: employee.department })) })
    } catch { ctx.res.json({ error: 'อ่านข้อมูลบัญชีไม่ได้' }, 503) }
  })
  router.post('/api/admin/users', async (ctx: ServerRouteContext) => {
    const requester = actor(ctx)
    if (!requester || !isAdministrator(requester.role)) { ctx.res.json({ error: 'ไม่มีสิทธิ์' }, 403); return }
    const id = ctx.body?.id
    const revision = ctx.body?.revision
    const input = ctx.body?.user
    if (id !== undefined && (typeof id !== 'string' || id.length > 80) ||
        revision !== undefined && (typeof revision !== 'string' || revision.length > 80 || !id) || !validUser(input, id !== undefined)) {
      ctx.res.json({ error: 'ตรวจข้อมูลบัญชีและรหัสผ่าน (อย่างน้อย 15 ตัวอักษร)' }, 400); return
    }
    try {
      const old = id ? (await auth.list()).find(user => user.id === id) : undefined
      if (id && !old) { ctx.res.json({ error: 'ไม่พบบัญชี' }, 404); return }
      if (revision !== undefined && old?.revision !== revision) {
        ctx.res.json({ error: 'บัญชีถูกเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่' }, 409); return
      }
      if (!canEditUser(requester, old, input.role, input.active)) {
        ctx.res.json({ error: 'ไม่มีสิทธิ์แก้ไขหรือกำหนดตำแหน่งนี้' }, 403); return
      }
      if (input.role === 'manager' || input.role === 'employee') {
        const db = await readDataset()
        if (!db.catalog.departments.includes(input.department!) ||
            input.role === 'employee' && db.employees.get(input.employee!.toUpperCase())?.department !== input.department) {
          ctx.res.json({ error: 'แผนกหรือรหัสพนักงานไม่ตรงกับข้อมูลจริง' }, 400); return
        }
      }
      const user = await auth.save(input, id, old?.revision)
      if (!user) { ctx.res.json({ error: 'บันทึกบัญชีไม่สำเร็จ' }, 409); return }
      ctx.res.json({ user })
    } catch (error) {
      ctx.res.json({ error: 'ไม่สามารถบันทึกบัญชีได้' }, (error as { code?: string }).code === '23505' ? 409 : 503)
    }
  })
}
