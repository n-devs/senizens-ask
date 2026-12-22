import { div, p, small, span, strong } from '@elitjs/el'
import { ArrowUpRight, ClipboardCheck } from 'lucide'
import { baseAgentOperations, type BaseAgentDraft } from '../../../../packages/contracts/agent-base.ts'
import { roleLabels, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { pluginHref, pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { action, icon } from '../../shared/ui.ts'
import { showAgents } from './page.ts'

// The chat shows the prepared Base Agent draft; nothing changes for any agent
// until the Super Admin reviews and saves it in the Agent System form.
export function agentDraftCard(user: UserProfile, draft: BaseAgentDraft) {
  const field = (title: string, value: string) => div({ className: 'account-draft-field' }, small(title), strong(value))
  return div({ className: 'account-draft-card' },
    div({ className: 'row' }, strong(icon(ClipboardCheck, 19), ' ' + baseAgentOperations[draft.operation] + ' — ' + roleLabels[draft.role]),
      span({ className: 'account-draft-state' }, 'รอ Super Admin ยืนยัน')),
    div({ className: 'account-draft-fields' },
      field('บุคลิก', draft.base.persona),
      field('เรื่องที่เน้น', draft.base.focus.join(', ')),
      field('เครื่องมือ', draft.base.tools?.length ? 'จำกัด ' + draft.base.tools.length + ' ตัว' : 'ตามสิทธิ์ Plugin'),
      field('Skill / ความรู้', (draft.base.skills?.length ? 'Skill ' + draft.base.skills.length + ' รายการ' : 'Skill ทั้งหมดของตำแหน่ง') + ' · ' +
        (draft.base.knowledge?.length ? 'เอกสาร ' + draft.base.knowledge.length + ' ฉบับ' : 'คลังตาม audience'))),
    p('ยังไม่มี Agent ตัวใดเปลี่ยน รายละเอียดเต็มจะเปิดให้ตรวจในแบบฟอร์ม Agent System'),
    action('chip', 'ตรวจสอบร่างใน Agent System', () => {
      // The draft lives only in this page's memory, never in storage or URLs.
      void showAgents(user, draft).then(() => {
        history.pushState(null, '', pluginHref('agent-system'))
        window.addEventListener('popstate', () => location.reload(), { once: true })
      }).catch(() => { location.href = pluginsHref })
    }, 'ตรวจสอบใน Agent System', icon(ArrowUpRight, 16)))
}
