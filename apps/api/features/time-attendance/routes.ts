import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import type { Dataset } from '../../../../packages/attendance/model.ts'
import { actor } from '../auth/routes.ts'
import { TimeAttendanceError, timeAttendanceReport, timeAttendanceScope } from './service.ts'

export function registerTimeAttendance(router: ServerRouter, readDataset: () => Promise<Dataset>) {
  const guarded = (run: (db: Dataset, ctx: ServerRouteContext, user: NonNullable<ReturnType<typeof actor>>) => unknown) =>
    async (ctx: ServerRouteContext) => {
      const user = actor(ctx)
      if (!user) { ctx.res.json({ error: 'กรุณาเข้าสู่ระบบ' }, 401); return }
      try { ctx.res.json(run(await readDataset(), ctx, user)) }
      catch (error) {
        if (error instanceof TimeAttendanceError) { ctx.res.json({ error: error.message }, error.status); return }
        ctx.res.json({ error: 'ไม่สามารถอ่านข้อมูลลงเวลาจาก PostgreSQL ได้' }, 503)
      }
    }
  router.get('/api/time-attendance', guarded((db, _ctx, user) => timeAttendanceScope(db, user)))
  router.post('/api/time-attendance/report', guarded((db, ctx, user) => timeAttendanceReport(db, user, ctx.body)))
}
