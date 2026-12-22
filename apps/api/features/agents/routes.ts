import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { isBaseAgentRole, validBaseAgentInput } from '../../../../packages/contracts/agent-base.ts'
import { actor } from '../auth/routes.ts'
import type { AgentBaseService } from './service.ts'

// Base Agent registry endpoints. authorizeRequest maps /api/agents* to the
// agent-system plugin; every write additionally requires Super Admin.
export function registerAgents(router: ServerRouter, service: AgentBaseService) {
  const deny = (ctx: ServerRouteContext, status: number, error: string) => { ctx.res.json({ error }, status) }
  router.get('/api/agents', async (ctx: ServerRouteContext) => {
    if (!actor(ctx)) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    try { ctx.res.json({ agents: await service.catalog() }) } catch { deny(ctx, 503, 'โหลด Base Agent ไม่สำเร็จ') }
  })
  router.post('/api/agents/update', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    if (user.role !== 'superadmin') { deny(ctx, 403, 'มีสิทธิ์แก้ไข Base Agent เฉพาะ Super Admin'); return }
    const role = ctx.body?.role
    if (!isBaseAgentRole(role)) { deny(ctx, 400, 'ตำแหน่งไม่ถูกต้อง'); return }
    const base = {
      persona: ctx.body?.persona, instructions: ctx.body?.instructions, focus: ctx.body?.focus,
      tools: ctx.body?.tools ?? [], skills: ctx.body?.skills ?? [], knowledge: ctx.body?.knowledge ?? [],
    }
    if (!validBaseAgentInput(base) || typeof ctx.body.revision !== 'string') { deny(ctx, 400, 'ข้อมูล Base Agent ไม่ถูกต้อง'); return }
    try {
      const updated = await service.save(role, ctx.body.revision, base)
      if (!updated) { deny(ctx, 409, 'Base Agent ถูกแก้ไขก่อนหน้า กรุณาโหลดใหม่'); return }
      ctx.res.json({ agent: updated })
    } catch { deny(ctx, 503, 'บันทึก Base Agent ไม่สำเร็จ') }
  })
  router.post('/api/agents/reset', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    if (user.role !== 'superadmin') { deny(ctx, 403, 'มีสิทธิ์คืนค่า Base Agent เฉพาะ Super Admin'); return }
    const role = ctx.body?.role
    if (!isBaseAgentRole(role) || typeof ctx.body?.revision !== 'string') { deny(ctx, 400, 'ตำแหน่งหรือ revision ไม่ถูกต้อง'); return }
    try {
      const restored = await service.restore(role, ctx.body.revision)
      if (!restored) { deny(ctx, 409, 'Base Agent ถูกแก้ไขก่อนหน้า กรุณาโหลดใหม่'); return }
      ctx.res.json({ agent: restored })
    } catch { deny(ctx, 503, 'คืนค่า Base Agent ไม่สำเร็จ') }
  })
}
