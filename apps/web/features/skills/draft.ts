import { div, p, small, span, strong } from '@elitjs/el'
import { ArrowUpRight, ClipboardCheck } from 'lucide'
import { skillOperations, type SkillDraft } from '../../../../packages/contracts/skills.ts'
import { roleLabels, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { pluginHref, pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { action, icon } from '../../shared/ui.ts'
import { showSkills } from './page.ts'

// The chat shows the agent's prepared skill draft; nothing is saved until the
// administrator reviews it in the Skill System form and presses save there.
export function skillDraftCard(user: UserProfile, draft: SkillDraft) {
  const field = (title: string, value: string) => div({ className: 'account-draft-field' }, small(title), strong(value))
  return div({ className: 'account-draft-card' },
    div({ className: 'row' }, strong(icon(ClipboardCheck, 19), ' ' + skillOperations[draft.operation]), span({ className: 'account-draft-state' }, 'รอผู้ดูแลยืนยัน')),
    div({ className: 'account-draft-fields' },
      field('ชื่อ Skill', draft.skill.name), field('คำอธิบาย', draft.skill.description),
      field('บทบาทที่ได้รับ', draft.skill.roles.map(role => roleLabels[role]).join(', '))),
    p('ยังไม่มีการบันทึก Skill คำสั่งเต็มจะเปิดให้ตรวจในแบบฟอร์ม'),
    action('chip', 'ตรวจสอบร่างใน Skill System', () => {
      // The draft lives only in this page's memory, never in storage or URLs.
      void showSkills(user, draft).then(() => {
        history.pushState(null, '', pluginHref('skill-system'))
        window.addEventListener('popstate', () => location.reload(), { once: true })
      }).catch(() => { location.href = pluginsHref })
    }, 'ตรวจสอบใน Skill System', icon(ArrowUpRight, 16)))
}
