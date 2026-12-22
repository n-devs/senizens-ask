import { div, p, small, strong } from '@elitjs/el'
import { CalendarOff, ArrowUpRight } from 'lucide'
import type { UserProfile } from '../../../../packages/contracts/auth.ts'
import type { LeaveDraft } from '../../../../packages/contracts/leave.ts'
import { pluginHref } from '../../../../packages/contracts/plugins.ts'
import { action, icon } from '../../shared/ui.ts'
import { showLeave } from './page.ts'

export function leaveDraftCard(user: UserProfile, draft: LeaveDraft) {
  return div({ className: 'account-draft-card' }, strong(icon(CalendarOff, 18), ' ร่างใบลา'), p(draft.type + ' · ' + draft.startsOn + ' ถึง ' + draft.endsOn + ' · ' + draft.days + ' วัน'),
    small('ยังไม่ได้ส่งคำขอ ต้องผ่านหัวหน้าแผนกและ HR'), action('chip', 'ตรวจสอบร่างใบลา', () => {
      void showLeave(user, draft).then(() => { history.pushState(null, '', pluginHref('leave-management')); window.addEventListener('popstate', () => location.reload(), { once: true }) }).catch(() => { location.href = pluginHref('leave-management') })
    }, 'ตรวจสอบร่างใบลา', icon(ArrowUpRight, 16)))
}
