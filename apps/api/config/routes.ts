import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { isConfigKey, validateSetting, publicConfig, type AppConfig, type ConfigKey } from '../../../packages/contracts/config.ts'
import { actor } from '../features/auth/routes.ts'

export type WriteConfig = (key: ConfigKey, value: unknown) => Promise<AppConfig>

export function registerSystemSettings(router: ServerRouter, read: () => Promise<AppConfig>, write?: WriteConfig) {
  router.get('/api/system/config', async (ctx: ServerRouteContext) => {
    if (!actor(ctx)) { ctx.res.json({ error: 'ไม่มีสิทธิ์' }, 403); return }
    try { ctx.res.json({ config: publicConfig(await read()), writable: !!write && actor(ctx)?.role === 'superadmin' }) }
    catch { ctx.res.json({ error: 'โหลดการตั้งค่าไม่สำเร็จ' }, 503) }
  })
  router.post('/api/system/config', async (ctx: ServerRouteContext) => {
    if (actor(ctx)?.role !== 'superadmin') { ctx.res.json({ error: 'ไม่มีสิทธิ์' }, 403); return }
    if (!write) { ctx.res.json({ error: 'ไม่สามารถเขียนการตั้งค่าได้' }, 503); return }
    const { key, value } = ctx.body ?? {}
    if (typeof key !== 'string' || !isConfigKey(key)) { ctx.res.json({ error: 'การตั้งค่าไม่ถูกต้อง' }, 400); return }
    let setting: unknown
    try { setting = validateSetting(key, value) }
    catch { ctx.res.json({ error: 'ค่าการตั้งค่าไม่ถูกต้อง' }, 400); return }
    try { ctx.res.json({ config: await write(key, setting) }) }
    catch { ctx.res.json({ error: 'บันทึกหรือรีเฟรช Cache ไม่สำเร็จ กรุณาโหลดใหม่เพื่อตรวจสอบ' }, 503) }
  })
}
