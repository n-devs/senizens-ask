import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import XLSX from 'xlsx'
import { knowledgeKind, type KnowledgeKind } from '../../../../packages/contracts/knowledge.ts'

// Turns an uploaded file into plain text for the knowledge base. Every parser
// runs locally; nothing is sent to an external service.
export class UnsupportedFile extends Error {}

const maxChars = 3_000_000
const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decodeEntities(text: string) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] !== '#') return entities[code.toLowerCase()] ?? match
    const value = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
    return Number.isFinite(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : ''
  })
}

// Plain text in UTF-8/UTF-16, falling back to Thai Windows-874 for legacy files.
export function decodeText(data: Buffer) {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data.subarray(2))
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data.subarray(2))
  const utf8 = new TextDecoder('utf-8').decode(data).replace(/^\uFEFF/, '')
  const broken = (utf8.match(/\uFFFD/g) ?? []).length
  return broken > 3 && broken > utf8.length / 200 ? new TextDecoder('windows-874').decode(data) : utf8
}

function stripMarkup(html: string) {
  return decodeEntities(html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|table)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, ''))
    // Markup indentation is not content.
    .split('\n').map((line) => line.trim()).join('\n')
}

// Office Open XML and OpenDocument files are ZIP packages; SheetJS reads them.
type ZipEntry = { path: string; entry: { content?: Uint8Array } }
function zipEntries(data: Buffer): ZipEntry[] {
  const zip = XLSX.CFB.read(data, { type: 'buffer' }) as { FullPaths: string[]; FileIndex: { content?: Uint8Array }[] }
  return zip.FullPaths.map((path, i) => ({ path: path.replace(/^Root Entry\//, '').replace(/^\//, ''), entry: zip.FileIndex[i] }))
}
const entryText = (entry: { content?: Uint8Array }) =>
  entry.content ? new TextDecoder('utf-8').decode(entry.content) : ''
const byNumber = (pattern: RegExp) => (a: { path: string }, b: { path: string }) =>
  Number(pattern.exec(a.path)?.[1] ?? 0) - Number(pattern.exec(b.path)?.[1] ?? 0)

function wordXml(xml: string) {
  return decodeEntities(xml
    .replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>|<w:cr\/>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ').replace(/<\/w:p>|<\/w:tr>/g, '\n')
    .replace(/<[^>]+>/g, ''))
}
function drawingXml(xml: string) {
  return decodeEntities(xml.replace(/<a:br\/>/g, '\n').replace(/<\/a:p>/g, '\n').replace(/<[^>]+>/g, ''))
}
function openDocumentXml(xml: string, slides: boolean) {
  let page = 0
  return decodeEntities(xml
    .replace(/<draw:page\b[^>]*>/g, () => slides ? '\n\n[สไลด์ ' + ++page + ']\n' : '\n')
    .replace(/<text:tab\/>/g, '\t').replace(/<text:line-break\/>/g, '\n').replace(/<text:s\/>/g, ' ')
    .replace(/<\/text:(p|h)>/g, '\n').replace(/<\/table:table-cell>/g, ' | ').replace(/<\/table:table-row>/g, '\n')
    .replace(/<[^>]+>/g, ''))
}

function docx(data: Buffer) {
  const entries = zipEntries(data)
  const main = entries.find((item) => item.path === 'word/document.xml')
  if (!main) throw new UnsupportedFile('ไม่พบเนื้อหาในไฟล์ Word')
  return wordXml(entryText(main.entry))
}

function pptx(data: Buffer) {
  const slide = /^ppt\/slides\/slide(\d+)\.xml$/
  const notes = /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/
  const entries = zipEntries(data)
  const slides = entries.filter((item) => slide.test(item.path)).sort(byNumber(slide))
  if (!slides.length) throw new UnsupportedFile('ไม่พบสไลด์ในไฟล์ PowerPoint')
  const noteText = new Map(entries.filter((item) => notes.test(item.path))
    .map((item) => [notes.exec(item.path)![1], drawingXml(entryText(item.entry)).trim()]))
  return slides.map((item) => {
    const number = slide.exec(item.path)![1]
    const note = noteText.get(number)
    return '[สไลด์ ' + number + ']\n' + drawingXml(entryText(item.entry)).trim() + (note ? '\nบันทึกผู้บรรยาย: ' + note : '')
  }).join('\n\n')
}

function openDocument(data: Buffer, slides: boolean) {
  const content = zipEntries(data).find((item) => item.path === 'content.xml')
  if (!content) throw new UnsupportedFile('ไม่พบเนื้อหาในไฟล์ OpenDocument')
  return openDocumentXml(entryText(content.entry), slides)
}

// Minimal RTF reader: keeps text and \uN characters, drops control groups.
function rtf(data: Buffer) {
  const source = data.toString('latin1')
  return source
    .replace(/\{\\\*[^{}]*\}/g, '')
    .replace(/\\u(-?\d+)\??/g, (_m, code: string) => String.fromCharCode((Number(code) + 65536) % 65536))
    .replace(/\\'([\da-f]{2})/gi, (_m, hex: string) => new TextDecoder('windows-874').decode(Uint8Array.of(parseInt(hex, 16))))
    .replace(/\\(par|line)\b ?/g, '\n').replace(/\\tab\b ?/g, '\t')
    .replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '')
}

// Sheets become one line per row, keeping each sheet's header with its rows.
function sheet(data: Buffer, extension: string) {
  const workbook = ['csv', 'tsv'].includes(extension)
    ? XLSX.read(decodeText(data), { type: 'string', raw: true, FS: extension === 'tsv' ? '\t' : undefined })
    : XLSX.read(data, { type: 'buffer', cellDates: true })
  return workbook.SheetNames.map((name) => {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, blankrows: false, raw: false })
    const lines = rows.map((row) => row.map((cell) => String(cell ?? '').trim()).join(' | ').replace(/( \| )+$/, ''))
      .filter((line) => line.replace(/[\s|]/g, ''))
    return lines.length ? '[ชีต ' + name + ']\n' + lines.join('\n') : ''
  }).filter(Boolean).join('\n\n')
}

const require = createRequire(import.meta.url)
async function pdf(data: Buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  // Character maps let Thai and other CID fonts map back to Unicode text.
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  const task = pdfjs.getDocument({
    data: new Uint8Array(data), cMapUrl: join(root, 'cmaps') + '/', cMapPacked: true,
    standardFontDataUrl: join(root, 'standard_fonts') + '/', disableFontFace: true, verbosity: 0,
  })
  try {
    const document = await task.promise
    const pages: string[] = []
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number)
      const content = await page.getTextContent()
      const text = content.items.map((item) => 'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '').join('')
      if (text.trim()) pages.push('[หน้า ' + number + ']\n' + text.trim())
      page.cleanup()
    }
    if (!pages.length) throw new UnsupportedFile('PDF นี้ไม่มีข้อความ (อาจเป็นภาพสแกน)')
    return pages.join('\n\n')
  } finally {
    await task.destroy()
  }
}

export async function extractText(filename: string, data: Buffer): Promise<{ kind: KnowledgeKind; text: string }> {
  const kind = knowledgeKind(filename)
  const extension = filename.toLowerCase().split('.').at(-1) ?? ''
  if (!kind) throw new UnsupportedFile('ยังไม่รองรับไฟล์ .' + extension)
  let text: string
  try {
    text = kind === 'pdf' ? await pdf(data)
      : kind === 'sheet' ? sheet(data, extension)
      : extension === 'docx' ? docx(data)
      : extension === 'pptx' ? pptx(data)
      : extension === 'odt' || extension === 'odp' ? openDocument(data, extension === 'odp')
      : extension === 'rtf' ? rtf(data)
      : ['html', 'htm', 'xml'].includes(extension) ? stripMarkup(decodeText(data))
      : decodeText(data)
  } catch (error) {
    if (error instanceof UnsupportedFile) throw error
    throw new UnsupportedFile('อ่านไฟล์นี้ไม่ได้ ไฟล์อาจเสียหายหรือมีรหัสผ่าน')
  }
  // PDFs often store Thai sara am as nikhahit + sara aa; recompose it.
  const clean = text.replace(/\u0e4d\u0e32/g, '\u0e33').replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  if (!clean) throw new UnsupportedFile('ไม่พบข้อความในไฟล์นี้')
  return { kind, text: clean.slice(0, maxChars) }
}

// ~1,000-character chunks on paragraph or line boundaries, with a short overlap
// so a sentence split between chunks is still found by either half.
export function chunkText(text: string, size = 1000, overlap = 150, limit = 4000) {
  const pieces: string[] = []
  for (const paragraph of text.split(/\n{2,}/)) {
    const lines = paragraph.length > size ? paragraph.split('\n') : [paragraph]
    for (const line of lines) {
      for (let i = 0; i < line.length; i += size) pieces.push(line.slice(i, i + size))
    }
  }
  const chunks: string[] = []
  let current = ''
  for (const piece of pieces) {
    if (current && current.length + piece.length + 1 > size) {
      chunks.push(current.trim())
      current = current.slice(-overlap) + '\n'
    }
    current += (current && !current.endsWith('\n') ? '\n' : '') + piece
  }
  if (current.trim()) chunks.push(current.trim())
  return chunks.filter(Boolean).slice(0, limit)
}
