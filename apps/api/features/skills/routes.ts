import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { isAdministrator } from '../../../../packages/contracts/auth.ts'
import { canManageSkill, validSkillInput } from '../../../../packages/contracts/skills.ts'
import { actor } from '../auth/routes.ts'
import type { SkillService } from './service.ts'

// Skill registry endpoints. authorizeRequest already maps /api/skills* to the
// skill-system plugin, so every caller holds the plugin; writes additionally
// require an administrator role and system skills require Super Admin.
export function registerSkills(router: ServerRouter, service: SkillService) {
  const deny = (ctx: ServerRouteContext, status: number, error: string) => { ctx.res.json({ error }, status) }
  router.get('/api/skills', async (ctx: ServerRouteContext) => {
    if (!actor(ctx)) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    try { ctx.res.json({ skills: await service.catalog() }) } catch { deny(ctx, 503, 'โหลด Skill ไม่สำเร็จ') }
  })
  router.post('/api/skills', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    if (!isAdministrator(user.role)) { deny(ctx, 403, 'ไม่มีสิทธิ์จัดการ Skill'); return }
    if (!validSkillInput(ctx.body)) { deny(ctx, 400, 'ข้อมูล Skill ไม่ถูกต้อง'); return }
    try { ctx.res.json({ skill: await service.create(ctx.body) }) } catch { deny(ctx, 503, 'บันทึก Skill ไม่สำเร็จ') }
  })
  router.post('/api/skills/update', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    const skill = await service.find(ctx.body?.id)
    if (!skill) { deny(ctx, 404, 'ไม่พบ Skill'); return }
    if (!canManageSkill(user, skill)) { deny(ctx, 403, 'ไม่มีสิทธิ์แก้ไข Skill นี้'); return }
    const revision = typeof ctx.body?.revision === 'string' ? ctx.body.revision : ''
    if (!validSkillInput(ctx.body) || !revision) { deny(ctx, 400, 'ข้อมูล Skill ไม่ถูกต้อง'); return }
    const { name, description, instructions, roles } = ctx.body
    try {
      const updated = await service.save(skill.id, revision, { name, description, instructions, roles })
      if (!updated) { deny(ctx, 409, 'Skill ถูกแก้ไขก่อนหน้า กรุณาโหลดใหม่'); return }
      ctx.res.json({ skill: updated })
    } catch { deny(ctx, 503, 'บันทึก Skill ไม่สำเร็จ') }
  })
  router.post('/api/skills/state', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    const skill = await service.find(ctx.body?.id)
    if (!skill) { deny(ctx, 404, 'ไม่พบ Skill'); return }
    if (!canManageSkill(user, skill)) { deny(ctx, 403, 'ไม่มีสิทธิ์เปิด–ปิด Skill นี้'); return }
    if (typeof ctx.body?.active !== 'boolean' || typeof ctx.body.revision !== 'string') { deny(ctx, 400, 'ข้อมูลสถานะไม่ถูกต้อง'); return }
    try {
      const updated = await service.save(skill.id, ctx.body.revision, { active: ctx.body.active })
      if (!updated) { deny(ctx, 409, 'Skill ถูกแก้ไขก่อนหน้า กรุณาโหลดใหม่'); return }
      ctx.res.json({ skill: updated })
    } catch { deny(ctx, 503, 'บันทึกสถานะ Skill ไม่สำเร็จ') }
  })
  router.post('/api/skills/delete', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { deny(ctx, 401, 'กรุณาเข้าสู่ระบบ'); return }
    const skill = await service.find(ctx.body?.id)
    if (!skill) { deny(ctx, 404, 'ไม่พบ Skill'); return }
    if (!canManageSkill(user, skill)) { deny(ctx, 403, 'ไม่มีสิทธิ์ลบ Skill นี้'); return }
    if (typeof ctx.body?.revision !== 'string') { deny(ctx, 400, 'กรุณาแนบ revision ของ Skill เดิม'); return }
    try {
      if (!await service.remove(skill.id, ctx.body.revision)) { deny(ctx, 409, 'Skill ถูกแก้ไขก่อนหน้า กรุณาโหลดใหม่'); return }
      ctx.res.json({ removed: true })
    } catch { deny(ctx, 503, 'ลบ Skill ไม่สำเร็จ') }
  })
}
