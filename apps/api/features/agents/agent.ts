import { roleLabels } from '../../../../packages/contracts/auth.ts'
import { accessList, baseAgentFocus, baseAgentOperations, isBaseAgentRole, validBaseAgentInput, type BaseAgent, type BaseAgentDraft } from '../../../../packages/contracts/agent-base.ts'
import type { ExecutiveCard } from '../../../../packages/contracts/ask.ts'
import { resultCard, type ToolArgs } from '../plugins/tool-safety.ts'
import { factoryBase, type AgentBaseService } from './service.ts'

export interface AgentBaseToolResult {
  result: Record<string, unknown>
  cards: ExecutiveCard[]
  draft?: BaseAgentDraft
}

const publicBase = ({ role, persona, system, revision, updatedAt, tools, skills, knowledge }: BaseAgent) => ({
  role, label: roleLabels[role], persona, system, revision, updatedAt,
  tools: tools ?? [], skills: skills ?? [], knowledge: knowledge ?? [],
})

// Read-only registry access for the model; writes are drafts only. The draft
// reaches every agent of the role only after the human save in the UI.
export async function agentBaseTool(name: string, args: ToolArgs, service: AgentBaseService): Promise<AgentBaseToolResult> {
  const bases = await service.catalog()
  if (name === 'agent_base_list') {
    const from = Number(args.offset ?? 0)
    const page = bases.slice(from, from + Number(args.limit ?? 10)).map(publicBase)
    return { result: { total: bases.length, agents: page }, cards: [resultCard('Base Agent รายตำแหน่ง', page)] }
  }
  if (name === 'agent_base_get') {
    if (!isBaseAgentRole(args.role)) return { result: { error: 'Unknown role' }, cards: [] }
    const base = bases.find(item => item.role === args.role)
    return base
      ? { result: { ...publicBase(base), instructions: base.instructions, focus: base.focus },
          cards: [resultCard('Base Agent ' + roleLabels[base.role], [{ บุคลิก: base.persona }, { เน้น: base.focus.join(', ') }])] }
      : { result: { error: 'Base Agent not found for that role' }, cards: [] }
  }
  // agent_base_prepare: one unsaved draft for the Agent System form.
  const role = args.role
  if (!isBaseAgentRole(role)) return { result: { error: 'Unknown role' }, cards: [] }
  const existing = bases.find(item => item.role === role)
  if (!existing) return { result: { error: 'Base Agent not found for that role' }, cards: [] }
  const operation = args.operation === 'reset' ? 'reset' : 'update'
  // A reset draft targets the factory baseline (content and access); an
  // update draft starts from the stored values and replaces them wholesale.
  let base = operation === 'reset' ? factoryBase(existing.role)
    : { persona: existing.persona, instructions: existing.instructions, focus: existing.focus, tools: existing.tools ?? [], skills: existing.skills ?? [], knowledge: existing.knowledge ?? [] }
  if (operation === 'update') {
    // An update states the full new baseline; nothing falls back silently.
    // Access lists come as comma-separated ids and always stay restrictions
    // on top of plugin permissions, never grants.
    const candidate = {
      persona: String(args.persona ?? '').trim(), instructions: String(args.instructions ?? '').trim(),
      focus: baseAgentFocus(args.focus) ?? [],
      tools: accessList(args.tools) ?? [], skills: accessList(args.skills) ?? [], knowledge: accessList(args.knowledge) ?? [],
    }
    if (!validBaseAgentInput(candidate))
      return { result: { error: 'Invalid base agent draft: persona (≤300), instructions (≤3000), 1–5 focus areas and valid tool/skill/knowledge id lists are required' }, cards: [] }
    base = candidate
  }
  const draft: BaseAgentDraft = { operation, role, revision: existing.revision, base }
  return {
    result: { prepared: true, saved: false, operation, role, label: roleLabels[role],
      note: 'ทุก Agent ของ' + roleLabels[role] + 'จะใช้ค่าใหม่นี้หลัง Super Admin ยืนยันในหน้า Agent System ความจำของแต่ละ Agent ไม่เปลี่ยน' },
    cards: [resultCard(baseAgentOperations[operation] + ' — ' + roleLabels[role], [{ บุคลิก: base.persona }, { เน้น: base.focus.join(', ') }])],
    draft,
  }
}
