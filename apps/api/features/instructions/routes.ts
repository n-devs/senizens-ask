import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { validInstructionInput } from '../../../../packages/contracts/instructions.ts'
import { actor } from '../auth/routes.ts'
import type { InstructionService } from './service.ts'

// Global instruction registry endpoints. authorizeRequest maps
// /api/instructions* to the instructions-system plugin; every write requires
// Super Admin. The safety core lives outside this registry and cannot be
// edited from here.
export function registerInstructions(router: ServerRouter, service: InstructionService) {
  const deny = (ctx: ServerRouteContext, status: number, error: string) => { ctx.res.json({ error }, status) }
  router.get('/api/instructions', async (ctx: ServerRouteContext) => {
    if (!actor(ctx)) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    try { ctx.res.json({ instructions: await service.catalog() }) } catch { deny(ctx, 503, 'โหลดกฎกลางไม่สำเร็จ') }
  })
  router.post('/api/instructions', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    if (user.role !== 'superadmin') { deny(ctx, 403, 'มีสิทธิ์จัดการกฎกลางเฉพาะ Super Admin'); return }
    if (!validInstructionInput(ctx.body)) { deny(ctx, 400, 'ข้อมูลกฎกลางไม่ถูกต้อง'); return }
    try { ctx.res.json({ instruction: await service.create(ctx.body) }) } catch { deny(ctx, 503, 'บันทึกกฎกลางไม่สำเร็จ') }
  })
  router.post('/api/instructions/update', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    const item = await service.find(ctx.body?.id)
    if (!item) { deny(ctx, 404, 'ไม่พบกฎกลาง'); return }
    if (user.role !== 'superadmin') { deny(ctx, 403, 'มีสิทธิ์แก้ไขกฎกลางเฉพาะ Super Admin'); return }
    const revision = typeof ctx.body?.revision === 'string' ? ctx.body.revision : ''
    if (!validInstructionInput(ctx.body) || !revision) { deny(ctx, 400, 'ข้อมูลกฎกลางไม่ถูกต้อง'); return }
    const { title, body } = ctx.body
    try {
      const updated = await service.save(item.id, revision, { title, body })
      if (!updated) { deny(ctx, 409, 'กฎกลางถูกแก้ไขก่อนหน้า กรุณาโหลดใหม่'); return }
      ctx.res.json({ instruction: updated })
    } catch { deny(ctx, 503, 'บันทึกกฎกลางไม่สำเร็จ') }
  })
  router.post('/api/instructions/state', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    const item = await service.find(ctx.body?.id)
    if (!item) { deny(ctx, 404, 'ไม่พบกฎกลาง'); return }
    if (user.role !== 'superadmin') { deny(ctx, 403, 'มีสิทธิ์เปิด–ปิดกฎกลางเฉพาะ Super Admin'); return }
    if (typeof ctx.body?.active !== 'boolean' || typeof ctx.body.revision !== 'string') { deny(ctx, 400, 'ข้อมูลสถานะไม่ถูกต้อง'); return }
    try {
      const updated = await service.save(item.id, ctx.body.revision, { active: ctx.body.active })
      if (!updated) { deny(ctx, 409, 'กฎกลางถูกแก้ไขก่อนหน้า กรุณาโหลดใหม่'); return }
      ctx.res.json({ instruction: updated })
    } catch { deny(ctx, 503, 'บันทึกสถานะกฎกลางไม่สำเร็จ') }
  })
  router.post('/api/instructions/delete', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    const item = await service.find(ctx.body?.id)
    if (!item) { deny(ctx, 404, 'ไม่พบกฎกลาง'); return }
    if (user.role !== 'superadmin') { deny(ctx, 403, 'มีสิทธิ์ลบกฎกลางเฉพาะ Super Admin'); return }
    if (typeof ctx.body?.revision !== 'string') { deny(ctx, 400, 'กรุณาแนบ revision ของกฎกลางเดิม'); return }
    try {
      if (!await service.remove(item.id, ctx.body.revision)) { deny(ctx, 409, 'กฎกลางถูกแก้ไขก่อนหน้า กรุณาโหลดใหม่'); return }
      ctx.res.json({ removed: true })
    } catch { deny(ctx, 503, 'ลบกฎกลางไม่สำเร็จ') }
  })
}
