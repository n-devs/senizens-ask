import { randomBytes } from 'node:crypto'
import { chroma, type MemoryStore } from '../apps/api/features/assistant/chroma.ts'

export async function checkMemory(store: MemoryStore) {
  // Independent of the browser cookie. Only this probe's owners are ever cleared.
  const owner = randomBytes(32).toString('hex')
  const other = randomBytes(32).toString('hex')
  const question = 'ตารางเวรแผนกครัว'
  const note = 'จำไว้ว่าผมดูแลแผนกครัว'
  await store.ping()
  try {
    try {
      await store.remember(owner, { question, reply: 'probe', at: Date.now() })
      // Overwrite :last so the earlier answer must come from the vector query.
      await store.remember(owner, { question: note, reply: '', at: Date.now(), note: true })
      const [matches, unrelated] = await Promise.all([
        store.recall(owner, 'ดูตารางเวรแผนกครัว'),
        store.recall(other, question),
      ])
      if (!matches.some((row) => row.question === question && row.reply === 'probe') ||
          !matches.some((row) => row.question === note && row.note))
        throw new Error('ChromaDB recall failed')
      if (unrelated.length) throw new Error('ChromaDB owner isolation failed')
    } finally {
      await store.clear(owner)
    }
    if ((await store.recall(owner, question)).length) throw new Error('ChromaDB cleanup failed')
  } finally {
    // Each probe agent got its own collection; remove both so checks leave nothing behind.
    await Promise.all([store.drop(owner), store.drop(other)]).catch(() => {})
  }
}

if (import.meta.main) {
  try {
    if (!process.env.CHROMA_URL) throw new Error('Missing CHROMA_URL')
    await checkMemory(chroma(process.env.CHROMA_URL))
    console.log('[memory] ChromaDB write, vector recall, note, isolation and cleanup passed.')
  } catch (error) {
    const reason = error instanceof Error ? error.message : ''
    console.error('[memory]', /^(?:Missing CHROMA_URL|ChromaDB (?:recall|owner isolation|cleanup) failed|Chroma HTTP \d{3})$/.test(reason)
      ? reason : 'Check CHROMA_URL and the ChromaDB service.')
    process.exitCode = 1
  }
}
