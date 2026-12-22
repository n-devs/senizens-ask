import type { Role } from './auth.ts'

// File types the Knowledge Import plugin can scan into ChromaDB.
export const knowledgeFormats = {
  pdf: ['pdf'],
  sheet: ['xlsx', 'xlsm', 'xls', 'ods', 'csv', 'tsv'],
  document: ['docx', 'odt', 'rtf'],
  slides: ['pptx', 'odp'],
  text: [
    'txt', 'md', 'markdown', 'sql', 'json', 'jsonl', 'xml', 'html', 'htm', 'yaml', 'yml', 'log', 'ini', 'conf',
    'js', 'ts', 'py', 'java', 'cs', 'go', 'php', 'rb', 'sh', 'ps1', 'css',
  ],
} as const
export type KnowledgeKind = keyof typeof knowledgeFormats
export const knowledgeExtensions: string[] = Object.values(knowledgeFormats).flat()
export const knowledgeKindLabels: Record<KnowledgeKind, string> = {
  pdf: 'PDF', sheet: 'Sheet', document: 'Document', slides: 'Slides', text: 'Text',
}
export const maxKnowledgeBytes = 20 * 1024 * 1024

export function knowledgeKind(filename: string): KnowledgeKind | undefined {
  const extension = filename.toLowerCase().split('.').at(-1) ?? ''
  return (Object.keys(knowledgeFormats) as KnowledgeKind[])
    .find((kind) => (knowledgeFormats[kind] as readonly string[]).includes(extension))
}

export interface KnowledgeDocument {
  id: string
  title: string
  filename: string
  kind: KnowledgeKind
  chunks: number
  chars: number
  bytes: number
  // Roles whose agents may use this document.
  audience: Role[]
  importedBy: string
  importedAt: number
}

export interface KnowledgeHit {
  doc: string
  title: string
  filename: string
  chunk: number
  text: string
  score: number
}

// One reference per document, in relevance order.
export function knowledgeRefs(hits: KnowledgeHit[]) {
  const refs = new Map<string, { title: string; filename: string }>()
  for (const hit of hits) if (!refs.has(hit.doc)) refs.set(hit.doc, { title: hit.title, filename: hit.filename })
  return [...refs.values()]
}
