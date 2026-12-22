import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { isPluginAction, pluginManifest } from '../../../../packages/contracts/plugins.ts'
import { actor } from '../auth/routes.ts'
import type { PluginService } from './service.ts'

export function registerPlugins(router: ServerRouter, service: PluginService) {
  router.get('/api/plugins', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    if (!user) { ctx.res.json({ error: 'กรุณาเข้าสู่ระบบ' }, 401); return }
    try {
      ctx.res.json({ plugins: await service.catalog(user), policies: await service.policies(user) })
    } catch { ctx.res.json({ error: 'โหลด Plugins ไม่สำเร็จ' }, 503) }
  })
  router.post('/api/plugins/state', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    const manifest = pluginManifest(ctx.body?.id)
    const action = ctx.body?.action
    if (!user) { ctx.res.json({ error: 'กรุณาเข้าสู่ระบบ' }, 401); return }
    if (!manifest || !isPluginAction(action)) { ctx.res.json({ error: 'Plugin หรือ action ไม่ถูกต้อง' }, 400); return }
    try {
      if (!await service.update(user, manifest.id, action)) { ctx.res.json({ error: 'ไม่มีสิทธิ์หรือสถานะไม่รองรับ' }, 403); return }
      ctx.res.json({ plugins: await service.catalog(user, true), policies: await service.policies(user) })
    } catch { ctx.res.json({ error: 'บันทึก Plugins ไม่สำเร็จ' }, 503) }
  })
  router.post('/api/plugins/policy', async (ctx: ServerRouteContext) => {
    const user = actor(ctx)
    const manifest = pluginManifest(ctx.body?.id)
    if (user?.role !== 'superadmin') { ctx.res.json({ error: 'ไม่มีสิทธิ์' }, 403); return }
    if (!manifest) { ctx.res.json({ error: 'Plugin ไม่ถูกต้อง' }, 400); return }
    try {
      if (!await service.setRoles(user, manifest.id, ctx.body?.roles)) { ctx.res.json({ error: 'Role ไม่ถูกต้อง' }, 400); return }
      ctx.res.json({ plugins: await service.catalog(user, true), policies: await service.policies(user) })
    } catch { ctx.res.json({ error: 'บันทึกสิทธิ์ Plugins ไม่สำเร็จ' }, 503) }
  })
}
