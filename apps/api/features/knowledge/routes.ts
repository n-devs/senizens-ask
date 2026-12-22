import type { IncomingMessage, ServerResponse } from '@elitjs/http'
import type { ServerRouter, ServerRouteContext } from '@elitjs/server'
import { createLogger } from '@elitjs/log'
import { isRole, roles, isAdministrator, fullData, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { knowledgeExtensions, maxKnowledgeBytes, type KnowledgeDocument } from '../../../../packages/contracts/knowledge.ts'
import { actor, actorOf } from '../auth/routes.ts'
import type { KnowledgeStore } from './store.ts'
import { documentId } from './store.ts'
import { chunkText, extractText, UnsupportedFile } from './extract.ts'

const log = createLogger('senizens:knowledge')

// Access to /api/knowledge* is limited to the Knowledge Import plugin in authorizeRequest.
export function registerKnowledge(router: ServerRouter, store?: KnowledgeStore) {
  const unavailable = (ctx: ServerRouteContext) => { ctx.res.json({ error: 'ยังไม่ได้ตั้งค่า ChromaDB สำหรับคลังความรู้' }, 503) }
  const canManage = (user?: UserProfile) => !!user && (isAdministrator(user.role) || fullData(user.role))
  router.get('/api/knowledge', async (ctx: ServerRouteContext) => {
    if (!store) { unavailable(ctx); return }
    try {
      ctx.res.json({ documents: (await store.list()).filter(doc => canManage(actor(ctx)) || !!actor(ctx) && doc.audience.includes(actor(ctx)!.role)), formats: knowledgeExtensions, maxBytes: maxKnowledgeBytes })
    } catch { ctx.res.json({ error: 'โหลดคลังความรู้ไม่สำเร็จ' }, 503) }
  })
  router.post('/api/knowledge/delete', async (ctx: ServerRouteContext) => {
    if (!store) { unavailable(ctx); return }
    const id = ctx.body?.id
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) { ctx.res.json({ error: 'เอกสารไม่ถูกต้อง' }, 400); return }
    try {
      await store.remove(id)
      ctx.res.json({ documents: await store.list() })
    } catch { ctx.res.json({ error: 'ลบเอกสารไม่สำเร็จ' }, 503) }
  })
  // Lets an importer check what a given role's agent would retrieve.
  router.post('/api/knowledge/search', async (ctx: ServerRouteContext) => {
    if (!store) { unavailable(ctx); return }
    const query = ctx.body?.query
    const role = ctx.body?.role ?? actor(ctx)?.role
    if (!canManage(actor(ctx)) && role !== actor(ctx)?.role) { ctx.res.json({ error: 'Access denied' }, 403); return }
    if (typeof query !== 'string' || !query.trim() || query.length > 500 || !isRole(role)) {
      ctx.res.json({ error: 'กรุณาพิมพ์คำค้น' }, 400); return
    }
    try { ctx.res.json({ hits: await store.search(query.trim(), role, 6) }) }
    catch { ctx.res.json({ error: 'ค้นคลังความรู้ไม่สำเร็จ' }, 503) }
  })
}

function reply(res: ServerResponse, status: number, body: object) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body))
}

// Elit's request wrapper only exposes the body as UTF-8 text, which would corrupt
// binary files, so read the underlying Node stream (or fetch Request) directly.
async function readBody(req: IncomingMessage, limit: number): Promise<Buffer | undefined> {
  const source = (req as unknown as { _req?: unknown })._req as
    { on?: NodeJS.ReadableStream['on']; arrayBuffer?: () => Promise<ArrayBuffer> } | undefined
  if (typeof source?.arrayBuffer === 'function') {
    const data = Buffer.from(await source.arrayBuffer())
    return data.length > limit ? undefined : data
  }
  const stream = source as NodeJS.ReadableStream | undefined
  if (!stream || typeof stream.on !== 'function') throw new Error('Unsupported request body')
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    // Past the limit the rest of the body is drained and discarded.
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size <= limit) chunks.push(chunk)
    })
    stream.on('end', () => resolve(size > limit ? undefined : Buffer.concat(chunks)))
    stream.on('error', reject)
  })
}

// Raw binary upload, handled before the JSON router (which would decode the body as text).
// Headers: X-File-Name (URI-encoded). Query: title, audience (comma-separated roles).
export async function importKnowledge(req: IncomingMessage, res: ServerResponse, store?: KnowledgeStore) {
  const user: UserProfile | undefined = actorOf(req)
  if (!user) return reply(res, 401, { error: 'กรุณาเข้าสู่ระบบ' })
  if (!store) return reply(res, 503, { error: 'ยังไม่ได้ตั้งค่า ChromaDB สำหรับคลังความรู้' })
  let filename = ''
  try { filename = decodeURIComponent(String(req.headers['x-file-name'] ?? '')) } catch { /* rejected below */ }
  filename = filename.split(/[\\/]/).at(-1)!.replace(/[\u0000-\u001f]/g, '').trim()
  const params = new URL(req.url ?? '/', 'http://localhost').searchParams
  const audience = [...new Set((params.get('audience') ?? '').split(',').filter(isRole))]
  if (!filename || filename.length > 200) return reply(res, 400, { error: 'ชื่อไฟล์ไม่ถูกต้อง' })
  if (!audience.length) return reply(res, 400, { error: 'เลือก Role ที่ใช้เอกสารนี้ได้อย่างน้อย 1 Role' })
  const data = await readBody(req, maxKnowledgeBytes)
  if (!data) return reply(res, 413, { error: 'ไฟล์ใหญ่เกิน ' + maxKnowledgeBytes / 1024 / 1024 + ' MB' })
  if (!data.length) return reply(res, 400, { error: 'ไฟล์ว่าง' })
  try {
    const { kind, text } = await extractText(filename, data)
    const chunks = chunkText(text)
    const title = (params.get('title') ?? '').trim().slice(0, 120) || filename.replace(/\.[^.]+$/, '')
    const document: KnowledgeDocument = {
      id: documentId(filename), title, filename, kind, chunks: chunks.length, chars: text.length, bytes: data.length,
      audience: roles.filter((role) => audience.includes(role)), importedBy: user.name, importedAt: Date.now(),
    }
    await store.add(document, chunks)
    log.info('Knowledge imported', { kind, chunks: chunks.length, bytes: data.length })
    reply(res, 200, { document })
  } catch (error) {
    if (error instanceof UnsupportedFile) return reply(res, 422, { error: error.message })
    log.warn('Knowledge import failed')
    reply(res, 503, { error: 'บันทึกเข้าคลังความรู้ไม่สำเร็จ ตรวจสอบ ChromaDB แล้วลองใหม่' })
  }
}
