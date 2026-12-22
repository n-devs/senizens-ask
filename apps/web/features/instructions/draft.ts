import { div, p, small, span, strong } from '@elitjs/el'
import { ArrowUpRight, ClipboardCheck } from 'lucide'
import { instructionOperations, type InstructionDraft } from '../../../../packages/contracts/instructions.ts'
import { type UserProfile } from '../../../../packages/contracts/auth.ts'
import { pluginHref, pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { action, icon } from '../../shared/ui.ts'
import { showInstructions } from './page.ts'

// The chat shows the prepared global-rule draft; no agent changes until the
// Super Admin reviews and saves it in the Instructions System form.
export function instructionDraftCard(user: UserProfile, draft: InstructionDraft) {
  const field = (title: string, value: string) => div({ className: 'account-draft-field' }, small(title), strong(value))
  return div({ className: 'account-draft-card' },
    div({ className: 'row' }, strong(icon(ClipboardCheck, 19), ' ' + instructionOperations[draft.operation]), span({ className: 'account-draft-state' }, 'รอ Super Admin ยืนยัน')),
    div({ className: 'account-draft-fields' }, field('ชื่อกฎ', draft.instruction.title), field('เนื้อหา', draft.instruction.body)),
    p('ยังไม่มี Agent ตัวใดเปลี่ยน กฎความปลอดภัยแกนของระบบแก้ไขไม่ได้และยังมีผลเสมอ'),
    action('chip', 'ตรวจสอบร่างใน Instructions System', () => {
      // The draft lives only in this page's memory, never in storage or URLs.
      void showInstructions(user, draft).then(() => {
        history.pushState(null, '', pluginHref('instructions-system'))
        window.addEventListener('popstate', () => location.reload(), { once: true })
      }).catch(() => { location.href = pluginsHref })
    }, 'ตรวจสอบใน Instructions System', icon(ArrowUpRight, 16)))
}
