import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { readFile, stat } from 'node:fs/promises'
import type { Dataset } from '../../../../packages/attendance/model.ts'
import { maxAnalysis, type Analysis } from '../../../../packages/contracts/analysis.ts'
import { datasetKey, otSummary } from './summary.ts'
import { fullData, isAdministrator } from '../../../../packages/contracts/auth.ts'
import { actor } from '../auth/routes.ts'

// Reading the file never calls a model. Visitors cannot trigger Qwen Code from the web.
export async function readAnalysis(file: string, db: Dataset): Promise<Analysis> {
  let raw: string
  let modified: Date
  try {
    ;[raw, { mtime: modified }] = await Promise.all([readFile(file, 'utf8'), stat(file)])
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'none' }
    throw error
  }
  const match = /^\uFEFF?dataset:\s*([a-f0-9]{12})\s*\r?\n([\s\S]*)$/.exec(raw)
  const text = match?.[2].trim()
  if (!match || !text || text.length > maxAnalysis) return { status: 'invalid' }
  return {
    status: match[1] === datasetKey(otSummary(db)) ? 'ready' : 'stale',
    text,
    createdAt: modified.toISOString(),
  }
}

export function registerAnalysis(router: ServerRouter, readDataset: () => Promise<Dataset>, file?: string, requireAuth = false) {
  router.get('/api/analysis', async (ctx: ServerRouteContext) => {
    const { res } = ctx
    const user = actor(ctx)
    if (requireAuth && (!user || !fullData(user.role) && !isAdministrator(user.role))) { res.json({ error: 'ไม่มีสิทธิ์เข้าถึงบทวิเคราะห์รวม' }, 403); return }
    if (!file) {
      res.json({ status: 'none' } satisfies Analysis)
      return
    }
    try {
      res.json(await readAnalysis(file, await readDataset()))
    } catch {
      res.json({ error: 'อ่านบทวิเคราะห์ไม่ได้ กรุณาลองอีกครั้ง' }, 503)
    }
  })
}
