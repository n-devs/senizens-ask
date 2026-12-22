import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { actor } from '../auth/routes.ts'
import { prepareRoster, rosterMatrix, rosterMonth, rosterQueue, rosterReport, rosterScope, RosterError, type RosterStore } from './service.ts'

export function registerRoster(router: ServerRouter, store: RosterStore) {
  const guarded = (run: (ctx: ServerRouteContext, user: NonNullable<ReturnType<typeof actor>>) => Promise<unknown>) => async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { ctx.res.json({ error: 'กรุณาเข้าสู่ระบบ' }, 401); return }
    try { ctx.res.json(await run(ctx, user)) }
    catch (error) { ctx.res.json({ error: error instanceof RosterError ? error.message : 'ระบบตารางเวร PostgreSQL ไม่พร้อมใช้งาน' }, error instanceof RosterError ? error.status : 503) }
  }
  router.get('/api/roster', guarded(async (_ctx, user) => rosterScope(await store.read(), user)))
  router.post('/api/roster/report', guarded(async (ctx, user) => rosterReport(await store.read(rosterMonth(ctx.body?.month)), user, ctx.body)))
  router.post('/api/roster/matrix', guarded(async (ctx, user) => rosterMatrix(await store.read(rosterMonth(ctx.body?.month)), user, ctx.body)))
  router.post('/api/roster/requests', guarded(async (ctx, user) => rosterQueue(await store.read(rosterMonth(ctx.body?.month)), user, ctx.body)))
  router.post('/api/roster/prepare', guarded(async (ctx, user) => prepareRoster(await store.read(rosterMonth(typeof ctx.body?.date === 'string' ? ctx.body.date.slice(0, 7) : null)), user, ctx.body)))
  router.post('/api/roster/submit', guarded((ctx, user) => store.submit(user, ctx.body)))
  router.post('/api/roster/decide', guarded((ctx, user) => store.decide(user, ctx.body)))
}
