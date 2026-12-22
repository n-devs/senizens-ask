import { div, p, small, span, strong } from '@elitjs/el'
import { ClipboardCheck, ArrowUpRight } from 'lucide'
import { accountOperations, type AccountDraft } from '../../../../packages/contracts/accounts.ts'
import { pluginHref, pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { roleLabels, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { action, icon } from '../../shared/ui.ts'
import { showAdmin } from './admin.ts'

export function accountDraftCard(user: UserProfile, draft: AccountDraft) {
  const account = draft.user
  const field = (title: string, value: string) => div({ className: 'account-draft-field' }, small(title), strong(value))
  return div({ className: 'account-draft-card' },
    div({ className: 'row' }, strong(icon(ClipboardCheck, 19), ' ' + accountOperations[draft.operation]), span({ className: 'account-draft-state' }, 'รอ Admin ยืนยัน')),
    div({ className: 'account-draft-fields' }, field('ชื่อผู้ใช้', account.username), field('ชื่อที่แสดง', account.name),
      field('ตำแหน่ง', roleLabels[account.role]), field('สถานะ', account.active === false ? 'ปิดใช้งาน' : 'เปิดใช้งาน'),
      account.department && field('แผนก', account.department), account.employee && field('รหัสพนักงาน', account.employee)),
    p('ยังไม่มีการเปลี่ยนแปลงบัญชี' + (draft.operation === 'create' || draft.operation === 'reset_password' ? ' · ตั้งรหัสผ่านในแบบฟอร์มเท่านั้น' : '')),
    action('chip', 'ตรวจสอบร่างใน Account Manager', () => {
      // The draft stays in this page's memory; no username/password or draft
      // payload is persisted in browser storage or query parameters.
      void showAdmin(user, draft).then(() => {
        history.pushState(null, '', pluginHref('account-manager'))
        window.addEventListener('popstate', () => location.reload(), { once: true })
      }).catch(() => { location.href = pluginsHref })
    }, 'ตรวจสอบใน Account Manager', icon(ArrowUpRight, 16)))
}
