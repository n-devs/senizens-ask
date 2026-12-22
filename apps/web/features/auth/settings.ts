import { render } from '@elitjs/dom'
import { button, div, form, h1, h2, input, label, p, small, span } from '@elitjs/el'
import { Settings, Puzzle, LogOut, MessageSquareText } from 'lucide'
import { pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { roleLabels, type UserProfile } from '../../../../packages/contracts/auth.ts'
import type { ConfigKey } from '../../../../packages/contracts/config.ts'
import { loadSystemConfig, saveSystemConfig } from '../../shared/api.ts'
import { brand, action, icon } from '../../shared/ui.ts'
import { signOut } from './login.ts'

const settings: { key: ConfigKey; title: string; detail: string }[] = [
  { key: 'aiChat', title: 'AI Chat', detail: 'อนุญาตให้ใช้ AI Model ตอบคำถามและเรียกเครื่องมือ' },
  { key: 'aiMemory', title: 'AI Memory', detail: 'เปิดใช้งานความจำส่วนตัวของ Agent ที่รองรับ ChromaDB' },
  { key: 'editChatTitle', title: 'แก้ไขชื่อบทสนทนา', detail: 'ให้ผู้ใช้เปลี่ยนชื่อ Chat ของตัวเอง' },
  { key: 'bookmarks', title: 'บันทึกบทสนทนา', detail: 'เปิดปุ่มบันทึกและรายการที่บันทึกไว้' },
  { key: 'suggestions', title: 'คำถามแนะนำ', detail: 'แสดงคำถามตัวอย่างและคำถามต่อยอด' },
  { key: 'welcomeTitle', title: 'ข้อความต้อนรับเริ่มต้น', detail: 'หัวข้อเริ่มต้นสำหรับหน้าผู้ช่วยที่ไม่มีชื่อ Agent' },
]

export async function showSystemSettings(user: UserProfile) {
  let state = await loadSystemConfig()
  render('#app', div({ className: 'admin-page' },
    div({ className: 'admin-header' }, brand(), div({ className: 'admin-actions' },
      action('chip', 'กลับ Plugins', () => { location.href = pluginsHref }, icon(Puzzle, 17), 'Plugins'),
      action('chip', 'เปิด AI Agent', () => { location.href = '/' }, icon(MessageSquareText, 17), 'AI Agent'),
      action('chip', 'ออกจากระบบ', () => void signOut(), icon(LogOut, 17), 'ออกจากระบบ'))),
    div({ className: 'admin-heading' }, span({ className: 'auth-icon' }, icon(Settings, 24)),
      div(h1('System Settings'), p(user.name + ' · ' + roleLabels[user.role]))),
    div({ className: 'admin-edit settings-panel' }, h2('Feature configuration'),
      p({ className: 'settings-description' }, 'บันทึกการตั้งค่าใน MongoDB และอัปเดต Redis Cache ทันที'),
      !state.writable && p({ role: 'status', className: 'settings-description' }, 'การตั้งค่าอ่านได้อย่างเดียว ตรวจสอบการเชื่อมต่อ MongoDB และ Redis'),
      settings.map(({ key, title, detail }) => form({
        className: 'setting-row',
        onSubmit: async (event: Event) => {
          event.preventDefault()
          const target = event.currentTarget as HTMLFormElement
          const field = target.querySelector<HTMLInputElement>('input')!
          const control = target.querySelector<HTMLButtonElement>('button')!
          const status = target.querySelector<HTMLElement>('[role=status]')!
          control.disabled = true; field.disabled = true; status.textContent = 'กำลังบันทึก…'
          try {
            const result = await saveSystemConfig(key, key === 'welcomeTitle' ? field.value : field.checked)
            state = { ...state, config: result.config }
            if (key === 'welcomeTitle') field.value = result.config.welcomeTitle
            else field.checked = !!result.config[key]
            status.textContent = 'บันทึกแล้ว'
          } catch { status.textContent = 'บันทึกหรือรีเฟรช Cache ไม่สำเร็จ กรุณาโหลดใหม่เพื่อตรวจสอบ' }
          finally { control.disabled = !state.writable; field.disabled = !state.writable }
        },
      },
      div({ className: 'setting-info' }, label({ for: 'setting-' + key }, title), small(detail)),
      key === 'welcomeTitle'
        ? input({ id: 'setting-' + key, className: 'setting-text', value: state.config.welcomeTitle, maxlength: 120, required: true, disabled: !state.writable })
        : input({ id: 'setting-' + key, type: 'checkbox', role: 'switch', className: 'setting-switch', checked: state.config[key], disabled: !state.writable }),
      button({ className: 'chip', type: 'submit', disabled: !state.writable }, 'บันทึก'),
      small({ role: 'status', className: 'setting-status' }, '')))),
  ))
}
