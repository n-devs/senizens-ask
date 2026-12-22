import { render } from '@elitjs/dom'
import { button, div, form, h1, h2, input, label, option, p, select, small, span, strong } from '@elitjs/el'
import {
  BookOpen, FileSpreadsheet, FileText, FileType, FileUp, LogOut, MessageSquareText, Presentation, Puzzle, Search, Trash2, X,
  type IconNode,
} from 'lucide'
import { pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { roleLabels, roles, isAdministrator, fullData, type Role, type UserProfile } from '../../../../packages/contracts/auth.ts'
import {
  knowledgeExtensions, knowledgeKind, knowledgeKindLabels, maxKnowledgeBytes,
  type KnowledgeDocument, type KnowledgeHit, type KnowledgeKind,
} from '../../../../packages/contracts/knowledge.ts'
import { deleteKnowledge, importKnowledge, loadKnowledge, searchKnowledge } from '../../shared/api.ts'
import { action, brand, icon } from '../../shared/ui.ts'
import { signOut } from '../auth/login.ts'

const kindIcons: Record<KnowledgeKind, IconNode> = {
  pdf: FileType, sheet: FileSpreadsheet, document: FileText, slides: Presentation, text: FileText,
}
type Pending = { file: File; status: 'waiting' | 'importing' | 'done' | 'failed'; message?: string }

const size = (bytes: number) => bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB'
const date = (at: number) => new Date(at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })

// Knowledge Import plugin: upload organization files, scan their text into the
// ChromaDB knowledge base, choose which roles' agents may use each document.
export async function showKnowledge(user: UserProfile) {
  const writable = isAdministrator(user.role) || fullData(user.role)
  let documents: KnowledgeDocument[] = []
  let loadError = ''
  let queue: Pending[] = []
  let audience: Role[] = [...roles]
  let busy = false
  let hits: KnowledgeHit[] | undefined
  let searchRole: Role = writable ? 'employee' : user.role
  let query = ''
  let notice = ''

  async function refresh() {
    try {
      documents = (await loadKnowledge()).documents
      loadError = ''
    } catch {
      loadError = 'โหลดคลังความรู้ไม่สำเร็จ ตรวจสอบ ChromaDB'
    }
  }

  function addFiles(files: FileList | null) {
    if (!files) return
    for (const file of files) {
      const kind = knowledgeKind(file.name)
      const problem = !kind ? 'ไม่รองรับไฟล์ประเภทนี้' : file.size > maxKnowledgeBytes ? 'ไฟล์ใหญ่เกิน ' + size(maxKnowledgeBytes) : undefined
      queue.push({ file, status: problem ? 'failed' : 'waiting', message: problem })
    }
    notice = ''
    paint()
  }

  async function runImport() {
    if (busy || !audience.length) return
    busy = true
    let imported = 0
    for (const item of queue.filter((entry) => entry.status === 'waiting')) {
      item.status = 'importing'
      paint()
      try {
        const doc = await importKnowledge(item.file, audience)
        item.status = 'done'
        item.message = doc.chunks + ' ส่วน · ' + doc.chars.toLocaleString('th-TH') + ' ตัวอักษร'
        imported++
      } catch (error) {
        item.status = 'failed'
        item.message = error instanceof Error ? error.message : 'นำเข้าไม่สำเร็จ'
      }
      paint()
    }
    await refresh()
    busy = false
    notice = imported ? 'นำเข้าแล้ว ' + imported + ' ไฟล์ Agent ใช้ความรู้ใหม่ได้ทันที' : ''
    paint()
  }

  async function remove(doc: KnowledgeDocument) {
    if (busy || !window.confirm('ลบ "' + doc.title + '" ออกจากคลังความรู้? Agent จะไม่ใช้เอกสารนี้อีก')) return
    busy = true
    paint()
    try {
      documents = (await deleteKnowledge(doc.id)).documents
      notice = 'ลบ "' + doc.title + '" แล้ว'
    } catch {
      notice = 'ลบเอกสารไม่สำเร็จ'
    }
    busy = false
    paint()
  }

  async function runSearch() {
    if (!query.trim()) return
    try { hits = (await searchKnowledge(query.trim(), searchRole)).hits }
    catch { hits = []; notice = 'ค้นคลังความรู้ไม่สำเร็จ' }
    paint()
  }

  const importer = () => div(
    { className: 'admin-edit kb-import' },
    h2('นำเข้าเอกสาร'),
    label(
      {
        className: 'kb-drop',
        onDragOver: (event: DragEvent) => { event.preventDefault(); (event.currentTarget as HTMLElement).classList.add('over') },
        onDragLeave: (event: DragEvent) => (event.currentTarget as HTMLElement).classList.remove('over'),
        onDrop: (event: DragEvent) => { event.preventDefault(); addFiles(event.dataTransfer?.files ?? null) },
      },
      icon(FileUp, 28),
      strong('ลากไฟล์มาวาง หรือคลิกเพื่อเลือก'),
      small('PDF · Sheet · Word · Slides · Markdown · SQL · Text สูงสุด ' + size(maxKnowledgeBytes) + ' ต่อไฟล์'),
      input({
        type: 'file', multiple: true, accept: knowledgeExtensions.map((ext) => '.' + ext).join(','),
        onChange: (event: Event) => {
          const field = event.currentTarget as HTMLInputElement
          addFiles(field.files)
          field.value = ''
        },
      }),
    ),
    !!queue.length && div(
      { className: 'kb-queue' },
      queue.map((item, i) => div(
        { className: 'kb-file ' + item.status },
        icon(kindIcons[knowledgeKind(item.file.name) ?? 'text'], 17),
        div(strong(item.file.name), small(item.message ?? size(item.file.size))),
        span({ className: 'kb-state' }, { waiting: 'รอนำเข้า', importing: 'กำลังสแกน…', done: 'สำเร็จ', failed: 'ไม่สำเร็จ' }[item.status]),
        item.status !== 'importing' && action('square', 'เอาออกจากรายการ', () => { queue.splice(i, 1); paint() }, icon(X, 15)),
      )),
    ),
    div(
      { className: 'kb-audience' },
      strong('Agent ของ Role ใดใช้เอกสารนี้ได้'),
      div({ className: 'plugin-permission-checks' }, roles.map((role) => label(
        input({
          type: 'checkbox', checked: audience.includes(role), disabled: busy,
          onChange: (event: Event) => {
            audience = (event.currentTarget as HTMLInputElement).checked
              ? roles.filter((item) => item === role || audience.includes(item))
              : audience.filter((item) => item !== role)
            paint()
          },
        }),
        roleLabels[role],
      ))),
    ),
    button(
      {
        type: 'button', className: 'plugin-primary', onClick: () => void runImport(),
        disabled: busy || !audience.length || !queue.some((item) => item.status === 'waiting'),
      },
      busy ? 'กำลังนำเข้า…' : 'สแกนเข้าคลังความรู้',
    ),
  )

  const tester = () => div(
    { className: 'admin-edit kb-search' },
    h2('ทดสอบการค้นหาของ Agent'),
    p({ className: 'settings-description' }, 'ดูว่า Agent ของแต่ละ Role จะได้ข้อความส่วนใดจากคลังความรู้'),
    form(
      { className: 'kb-search-form', onSubmit: (event: Event) => { event.preventDefault(); void runSearch() } },
      label({ className: 'plugin-search' }, icon(Search, 18), input({
        type: 'search', placeholder: 'เช่น ระเบียบการลาพักร้อน', value: query, maxlength: 500,
        onInput: (event: Event) => { query = (event.currentTarget as HTMLInputElement).value },
      })),
      label({ className: 'kb-role' }, 'มุมมอง', select(
        { 'aria-label': 'ค้นหาในมุมมองของ Role', onChange: (event: Event) => { searchRole = (event.currentTarget as HTMLSelectElement).value as Role } },
        (writable ? roles : [user.role]).map((role) => option({ value: role, selected: role === searchRole }, roleLabels[role])),
      )),
      button({ type: 'submit', className: 'chip' }, 'ค้นหา'),
    ),
    hits && (hits.length
      ? div({ className: 'kb-hits' }, hits.map((hit) => div(
        { className: 'kb-hit' },
        div({ className: 'row' }, strong(hit.title), span({ className: 'plugin-kind' }, 'ตรง ' + Math.round(hit.score * 100) + '%')),
        p(hit.text.length > 360 ? hit.text.slice(0, 360) + '…' : hit.text),
        small(hit.filename + ' · ส่วนที่ ' + (hit.chunk + 1)),
      )))
      : p({ className: 'empty' }, 'ไม่พบข้อความที่เกี่ยวข้องสำหรับ Role นี้')),
  )

  const library = () => div(
    { className: 'admin-list kb-library' },
    div({ className: 'row' }, h2('เอกสารในคลังความรู้'), span({ className: 'plugin-tab-count' }, documents.length)),
    loadError ? p({ className: 'auth-error' }, loadError)
      : documents.length ? documents.map((doc) => div(
        { className: 'admin-user kb-doc' },
        span({ className: 'kb-icon ' + doc.kind }, icon(kindIcons[doc.kind], 18)),
        div(
          strong(doc.title),
          small(doc.filename + ' · ' + knowledgeKindLabels[doc.kind] + ' · ' + doc.chunks + ' ส่วน · ' + size(doc.bytes)),
          small('นำเข้าโดย ' + doc.importedBy + ' · ' + date(doc.importedAt)),
          div({ className: 'plugin-role-list' }, doc.audience.map((role) => span(roleLabels[role]))),
        ),
        writable && action('square', 'ลบ ' + doc.title, () => void remove(doc), icon(Trash2, 17)),
      ))
      : p({ className: 'empty' }, 'ยังไม่มีเอกสาร นำเข้าไฟล์แรกเพื่อให้ Agent เริ่มใช้ความรู้ขององค์กร'),
  )

  function paint() {
    render('#app', div(
      { className: 'admin-page kb-page' },
      div({ className: 'admin-header' }, brand(), div({ className: 'admin-actions' },
        action('chip', 'กลับ Plugins', () => { location.href = pluginsHref }, icon(Puzzle, 17), 'Plugins'),
        action('chip', 'เปิด AI Agent', () => { location.href = '/' }, icon(MessageSquareText, 17), 'AI Agent'),
        action('chip', 'ออกจากระบบ', () => void signOut(), icon(LogOut, 17), 'ออกจากระบบ'))),
      div({ className: 'admin-heading' }, span({ className: 'auth-icon' }, icon(BookOpen, 24)),
        div(h1('คลังความรู้'), p('เอกสารที่นำเข้าจะถูกสแกนเก็บใน ChromaDB ให้ Agent ทุกคนใช้เป็นแหล่งความรู้หลักตามสิทธิ์ Role · ' + user.name))),
      notice && p({ className: 'plugin-notice', role: 'status' }, notice),
      div({ className: 'admin-grid' }, writable ? importer() : div({ className: 'admin-edit' }, h2('สิทธิ์การใช้งาน'), p('ค้นหาและอ่านเอกสารที่อนุญาตสำหรับ Role ของคุณเท่านั้น')), tester()),
      library(),
    ))
  }

  await refresh()
  paint()
}
