import { createHash } from 'node:crypto'

const words = new Intl.Segmenter('th', { granularity: 'word' })
const stop = new Set(['ที่', 'และ', 'ของ', 'ใน', 'ครับ', 'ค่ะ', 'ให้', 'ได้', 'ไหม', 'จะ', 'เป็น'])

// Local lexical embeddings. Keep the dimensions and tokenizer stable for this collection.
export function vector(text: string) {
  const features = new Set<string>()
  for (const token of words.segment(text.normalize('NFKC').toLowerCase())) {
    if (!token.isWordLike || stop.has(token.segment)) continue
    features.add('w:' + token.segment)
    for (let i = 0; i + 3 <= token.segment.length; i++)
      features.add('g:' + token.segment.slice(i, i + 3))
  }
  if (!features.size) features.add('w:' + text)
  const values = Array<number>(1024).fill(0)
  for (const feature of features) {
    const hash = createHash('sha256').update(feature).digest()
    const slot = hash.readUInt16LE() % values.length
    values[slot] += (hash[2] & 1 ? 1 : -1) * (feature.startsWith('w:') ? 2 : 1)
  }
  const norm = Math.hypot(...values) || 1
  return values.map((n) => n / norm)
}
