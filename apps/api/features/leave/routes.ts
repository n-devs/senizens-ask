import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { actor } from '../auth/routes.ts'
import { LeaveError, leaveMonth, leaveReport, leaveScope, prepareLeave, type LeaveStore } from './service.ts'

export function registerLeave(router: ServerRouter, store: LeaveStore) {
  const guard = (run: (ctx: ServerRouteContext, user: NonNullable<ReturnType<typeof actor>>) => Promise<unknown>) => async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) return void ctx.res.json({ error: 'กรุณาเข้าสู่ระบบ' }, 401)
    try { ctx.res.json(await run(ctx, user)) }
    catch (error) { ctx.res.json({ error: error instanceof LeaveError ? error.message : 'ระบบใบลา PostgreSQL ไม่พร้อมใช้งาน' }, error instanceof LeaveError ? error.status : 503) }
  }
  router.get('/api/leave', guard(async (_ctx, user) => leaveScope(await store.read(), user)))
  router.post('/api/leave/report', guard(async (ctx, user) => leaveReport(await store.read(leaveMonth(ctx.body?.month)), user, ctx.body)))
  router.post('/api/leave/prepare', guard(async (ctx, user) => prepareLeave(await store.read(), user, ctx.body)))
  router.post('/api/leave/submit', guard((ctx, user) => store.submit(user, ctx.body)))
  router.post('/api/leave/decide', guard((ctx, user) => store.decide(user, ctx.body)))
}
