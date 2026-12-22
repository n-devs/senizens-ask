import { div, p, small, strong } from '@elitjs/el'
import { ArrowUpRight, ClipboardCheck } from 'lucide'
import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import { rosterShiftLabels, type RosterDraft } from '../../../../packages/contracts/roster.ts'
import { pluginHref, pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { action, icon } from '../../shared/ui.ts'
import { showRoster } from './page.ts'

export function rosterDraftCard(user: UserProfile, draft: RosterDraft) {
  return div({ className: 'account-draft-card' }, strong(icon(ClipboardCheck, 18), ' ร่างคำขอจัดเวร'),
    p(draft.employee + ' · ' + draft.department + ' · ' + draft.date), p((draft.expected ?? 'ยังไม่ได้จัดเวร') + ' → ' + draft.shift + ' · ' + rosterShiftLabels[draft.shift]), p(draft.reason),
    small('ยังไม่ส่งคำขอและไม่เปลี่ยนตารางเวร'), action('chip', 'ตรวจสอบร่างจัดเวร', () => {
      void showRoster(user, draft).then(() => { history.pushState(null, '', pluginHref('roster-management')); window.addEventListener('popstate', () => location.reload(), { once: true }) }).catch(() => { location.href = pluginsHref })
    }, 'ตรวจสอบร่างใน Roster Management', icon(ArrowUpRight, 16)))
}
