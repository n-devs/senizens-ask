import { render } from '@elitjs/dom'
import { button, div, form, h1, h2, input, label, option, p, select, small, span, strong } from '@elitjs/el'
import { LogOut, MessageSquareText, Plus, ShieldCheck, Search, Users, UserCheck, UserX, Wrench, Puzzle } from 'lucide'
import { isAdministrator, canEditUser, manageableRoles, roles, roleLabels, type Role, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { accountOperations, accountTools, type AccountDraft } from '../../../../packages/contracts/accounts.ts'
import { ApiError, loadUsers, saveUser } from '../../shared/api.ts'
import { action, brand, icon } from '../../shared/ui.ts'
import { signOut } from './login.ts'
import { pluginsHref } from '../../../../packages/contracts/plugins.ts'

export async function showAdmin(user: UserProfile, proposal?: AccountDraft) {
  const writable = isAdministrator(user.role)
  let data = await loadUsers()
  let selected = proposal?.id ? data.users.find(account => account.id === proposal.id) : undefined
  let draft = proposal
  let notice = ''
  if (proposal?.id && selected?.revision !== proposal.revision) {
    selected = undefined; draft = undefined; notice = 'ร่างนี้หมดอายุแล้ว เพราะบัญชีมีการเปลี่ยนแปลง กรุณาตรวจสอบบัญชีใหม่'
  }
  let search = '', roleFilter = '', statusFilter = ''
  const metric = (symbol: typeof Users, title: string, value: number, tone: string) =>
    div({ className: 'account-metric' }, span({ className: 'account-metric-icon ' + tone }, icon(symbol, 21)),
      div(small(title), strong(value.toLocaleString('th-TH'))))
  function choose(account?: UserProfile) {
    selected = account; draft = undefined; notice = ''; paint()
  }
  function rows() {
    const query = search.trim().toLowerCase()
    const matches = data.users.filter(account =>
      (!query || [account.username, account.name, account.email, account.department, account.employee].some(value => value?.toLowerCase().includes(query))) &&
      (!roleFilter || account.role === roleFilter) &&
      (!statusFilter || account.active === (statusFilter === 'active')))
    return div(small({ className: 'account-result-count' }, matches.length + ' จาก ' + data.users.length + ' บัญชี'),
      matches.length ? matches.map(account => div({ className: 'admin-user' + (account.id === selected?.id ? ' account-selected' : '') },
        span({ className: 'avatar' }, account.name.slice(0, 2).toUpperCase()),
        div(strong(account.name), small(account.username + ' · ' + roleLabels[account.role]), account.email && small(account.email), small(account.agent.scope)),
        span({ className: 'account-state ' + (account.active ? 'account-active' : 'account-disabled') }, account.active ? 'ใช้งาน' : 'ปิดใช้งาน'),
        canEditUser(user, account, account.role, true) && action('chip', 'แก้ไข ' + account.username, () => choose(account), 'แก้ไข')))
        : p({ className: 'account-empty' }, 'ไม่พบบัญชีที่ตรงกับการค้นหา'))
  }
  const filterRows = () => render('#account-results', rows())
  function paint() {
    const editing = selected
    const initial = draft?.user ?? editing
    const mustPassword = !editing || draft?.operation === 'reset_password'
    const lockedRole = editing?.role === 'superadmin' || user.role === 'admin' && editing?.role === 'admin'
    const availableRoles = lockedRole && editing ? [editing.role] : manageableRoles(user.role)
    const active = data.users.filter(account => account.active).length
    render('#app', div({ className: 'admin-page' },
      div({ className: 'admin-header' }, brand(), div({ className: 'admin-actions' },
        action('chip', 'กลับ Plugins', () => { location.href = pluginsHref }, icon(Puzzle, 17), 'Plugins'),
        action('chip', 'เปิด AI Agent', () => { location.href = '/' }, icon(MessageSquareText, 17), 'AI Agent'),
        action('chip', 'ออกจากระบบ', () => void signOut(), icon(LogOut, 17), 'ออกจากระบบ'))),
      div({ className: 'admin-heading' }, span({ className: 'auth-icon' }, icon(ShieldCheck, 24)),
        div(h1('Account Manager'), p('จัดการบัญชีผู้ใช้และสิทธิ์ · ' + user.name + ' · ' + roleLabels[user.role]))),
      div({ className: 'account-metrics' }, metric(Users, 'บัญชีทั้งหมด', data.users.length, 'all'),
        metric(UserCheck, 'เปิดใช้งาน', active, 'enabled'), metric(UserX, 'ปิดใช้งาน', data.users.length - active, 'disabled')),
      div({ className: 'admin-grid' },
        div({ className: 'admin-list' },
          div({ className: 'row' }, h2('บัญชีผู้ใช้'), writable && action('new-chat', 'เพิ่มผู้ใช้', () => choose(), icon(Plus, 17), 'เพิ่มผู้ใช้')),
          div({ className: 'account-filters' },
            label({ className: 'account-search' }, icon(Search, 18), input({ type: 'search', placeholder: 'ค้นหาชื่อหรือชื่อผู้ใช้', 'aria-label': 'ค้นหาบัญชี', value: search,
              onInput: (e: Event) => { search = (e.target as HTMLInputElement).value; filterRows() } })),
            select({ 'aria-label': 'กรองตำแหน่ง', onChange: (e: Event) => { roleFilter = (e.target as HTMLSelectElement).value; filterRows() } },
              option({ value: '', selected: !roleFilter }, 'ทุกตำแหน่ง'), roles.filter(role => user.role === 'superadmin' || role !== 'superadmin').map(role => option({ value: role, selected: roleFilter === role }, roleLabels[role]))),
            select({ 'aria-label': 'กรองสถานะ', onChange: (e: Event) => { statusFilter = (e.target as HTMLSelectElement).value; filterRows() } },
              option({ value: '', selected: !statusFilter }, 'ทุกสถานะ'), option({ value: 'active', selected: statusFilter === 'active' }, 'ใช้งาน'), option({ value: 'inactive', selected: statusFilter === 'inactive' }, 'ปิดใช้งาน'))),
          div({ id: 'account-results' }, rows())),
        writable ? div({ className: 'account-side' },
          div({ className: 'admin-edit' }, h2(draft ? 'ตรวจสอบร่าง · ' + accountOperations[draft.operation] : editing ? 'แก้ไขบัญชี' : 'สร้างบัญชีใหม่'),
            draft && p({ className: 'account-draft-note' }, 'ร่างจาก AI ยังไม่ได้บันทึก ตรวจสอบรายละเอียดและกดยืนยันด้วยตัวเอง'),
            notice && p({ role: 'status', className: 'account-draft-note' }, notice),
            form({ className: 'auth-form', onSubmit: async (event: Event) => {
              event.preventDefault()
              const target = event.currentTarget as HTMLFormElement
              const fields = new FormData(target)
              const control = target.querySelector<HTMLButtonElement>('button[type=submit]')!
              const error = target.querySelector<HTMLElement>('.auth-error')!
              control.disabled = true; error.textContent = ''
              const password = String(fields.get('password') ?? '')
              try {
                await saveUser({ username: String(fields.get('username')), name: String(fields.get('name')), role: String(fields.get('role')) as Role,
                  email: String(fields.get('email') || '').trim() || undefined,
                  department: String(fields.get('department') || '') || undefined, employee: String(fields.get('employee') || '') || undefined,
                  active: fields.get('active') === 'true', ...(password ? { password } : {}) }, editing?.id, editing?.revision)
                if (editing?.id === user.id) { location.href = '/'; return }
                data = await loadUsers(); selected = undefined; draft = undefined; notice = 'บันทึกบัญชีเรียบร้อย'; paint()
              } catch (e) {
                error.textContent = e instanceof ApiError && e.status === 409
                  ? 'ชื่อบัญชีซ้ำหรือข้อมูลบัญชีเปลี่ยนแปลงแล้ว กรุณาโหลดใหม่'
                  : 'บันทึกไม่สำเร็จ ตรวจชื่อบัญชี รหัสผ่าน และแผนก/รหัสพนักงาน'
                control.disabled = false
              }
            } },
            label('ชื่อผู้ใช้', input({ name: 'username', required: true, maxlength: 80, value: initial?.username ?? '' })),
            label('ชื่อที่แสดง', input({ name: 'name', required: true, maxlength: 80, value: initial?.name ?? '' })),
            label('อีเมล', input({ name: 'email', type: 'email', maxlength: 254, value: initial?.email ?? editing?.email ?? '' })),
            label('ตำแหน่งงาน', select({ name: 'role' }, availableRoles.map(role => option({ value: role, selected: role === (initial?.role ?? 'employee') }, roleLabels[role])))),
            label('แผนก (หัวหน้าแผนก / พนักงาน)', select({ name: 'department' }, option({ value: '' }, 'เลือกแผนก'),
              data.departments.map(department => option({ value: department, selected: department === initial?.department }, department)))),
            label('รหัสพนักงาน (เฉพาะพนักงาน)', select({ name: 'employee' }, option({ value: '' }, 'เลือกรหัสพนักงาน'),
              data.employees.map(employee => option({ value: employee.id, selected: employee.id === initial?.employee }, employee.id + ' · ' + employee.department)))),
            label(mustPassword ? 'รหัสผ่าน (อย่างน้อย 15 ตัวอักษร)' : 'รหัสผ่านใหม่ (เว้นว่างเพื่อคงเดิม)',
              input({ name: 'password', type: 'password', autocomplete: 'new-password', required: mustPassword, minlength: 15 })),
            label('สถานะบัญชี', select({ name: 'active' }, option({ value: 'true', selected: initial?.active !== false }, 'ใช้งาน'),
              !lockedRole && option({ value: 'false', selected: initial?.active === false }, 'ปิดใช้งาน'))),
            p({ className: 'auth-error', role: 'alert' }, ''),
            button({ type: 'submit', className: 'auth-submit' }, draft ? 'ยืนยันและบันทึกบัญชี' : 'บันทึกบัญชี'),
            draft && action('chip', 'ยกเลิกร่าง', () => choose(), 'ยกเลิกร่าง'))),
          div({ className: 'admin-edit account-tools' }, h2(icon(Wrench, 19), ' เครื่องมือของ AI Agent'),
            accountTools.map(tool => p({ className: 'account-tool-line' }, icon(ShieldCheck, 16), tool.label)),
            small('Agent อ่านข้อมูลและเตรียมร่างได้ การบันทึกต้องยืนยันโดยผู้ดูแลระบบ'),
            action('chip', 'ถาม AI Agent', () => { location.href = '/' }, 'ถาม AI Agent', icon(MessageSquareText, 16)))) : div({ className: 'admin-edit' }, h2('สิทธิ์การใช้งาน'), p('ดูข้อมูลบัญชีตามขอบเขต Role เท่านั้น การเพิ่มและแก้ไขบัญชีต้องใช้ Admin')),
      ),
    ))
  }
  paint()
}

