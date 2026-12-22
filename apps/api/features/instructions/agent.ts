import { instructionOperations, validInstructionInput, type Instruction, type InstructionDraft } from '../../../../packages/contracts/instructions.ts'
import type { ExecutiveCard } from '../../../../packages/contracts/ask.ts'
import { resultCard, type ToolArgs } from '../plugins/tool-safety.ts'
import type { InstructionService } from './service.ts'

export interface InstructionToolResult {
  result: Record<string, unknown>
  cards: ExecutiveCard[]
  draft?: InstructionDraft
}

const publicInstruction = ({ id, title, active, system }: Instruction) => ({ id, title, active, system })

// Read-only registry access for the model; writes are drafts only. Global
// rules are not secret — returning the full text is intended use.
export async function instructionTool(name: string, args: ToolArgs, service: InstructionService): Promise<InstructionToolResult> {
  const items = await service.catalog()
  if (name === 'instruction_list') {
    const from = Number(args.offset ?? 0)
    const page = items.slice(from, from + Number(args.limit ?? 10)).map(publicInstruction)
    return { result: { total: items.length, instructions: page }, cards: [resultCard('กฎกลางของระบบ', page)] }
  }
  if (name === 'instruction_get') {
    const item = items.find(entry => entry.id === args.id)
    return item
      ? { result: { ...publicInstruction(item), title: item.title, body: item.body },
          cards: [resultCard(item.title, [{ เนื้อหา: item.body }, { สถานะ: item.active ? 'เปิดใช้งาน' : 'ปิดใช้งาน' }])] }
      : { result: { error: 'Instruction not found' }, cards: [] }
  }
  // instruction_prepare: one unsaved draft for the Instructions System form.
  const operation = args.operation === 'update' ? 'update' : 'create'
  if (operation === 'update' && typeof args.id !== 'string')
    return { result: { error: 'Update requires the exact instruction id' }, cards: [] }
  const existing = operation === 'update' ? items.find(item => item.id === args.id) : undefined
  if (operation === 'update' && !existing)
    return { result: { error: 'Instruction not found' }, cards: [] }
  const input = { title: String(args.title ?? '').trim(), body: String(args.body ?? '').trim() }
  if (!validInstructionInput(input))
    return { result: { error: 'Invalid instruction draft: title (≤80) and body (≤1000) are required' }, cards: [] }
  const draft: InstructionDraft = {
    operation,
    ...(existing ? { id: existing.id, revision: existing.revision } : {}),
    instruction: input,
  }
  return {
    result: { prepared: true, saved: false, operation, instruction: input, requiresConfirmation: 'Super Admin ต้องยืนยันในหน้า Instructions System ก่อนใช้จริง กฎความปลอดภัยแกนแก้ไม่ได้' },
    cards: [resultCard(instructionOperations[operation], [{ ชื่อกฎ: input.title }, { เนื้อหา: input.body }])],
    draft,
  }
}
