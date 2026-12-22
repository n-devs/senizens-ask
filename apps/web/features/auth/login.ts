import { render } from '@elitjs/dom'
import { button, div, form, h1, input, label, p, span } from '@elitjs/el'
import { LockKeyhole } from 'lucide'
import { ApiError, login, logout } from '../../shared/api.ts'
import { brand, icon } from '../../shared/ui.ts'

export function showLogin() {
  let pending = false
  const error = p({ className: 'auth-error', role: 'alert' }, '')
  const submit = button({ className: 'auth-submit', type: 'submit' }, 'เข้าสู่ระบบ')
  render('#app', div({ className: 'auth-screen' }, div({ className: 'auth-card' },
    brand(), span({ className: 'auth-icon' }, icon(LockKeyhole, 23)),
    h1('เข้าสู่ระบบ'), p({ className: 'auth-description' }, 'เข้าสู่ระบบเพื่อใช้งานผู้ช่วย AI และข้อมูลตามสิทธิ์ของคุณ'),
    form({ className: 'auth-form', onSubmit: async (event: Event) => {
      event.preventDefault()
      if (pending) return
      const target = event.currentTarget as HTMLFormElement
      const data = new FormData(target)
      pending = true
      const control = target.querySelector('button')!
      control.disabled = true
      const message = target.querySelector<HTMLElement>('.auth-error')!
      message.textContent = ''
      try {
        await login(String(data.get('username')), String(data.get('password')))
        window.location.reload()
      } catch (e) {
        message.textContent = e instanceof ApiError && e.status === 401 ? 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง'
          : e instanceof ApiError && e.status === 429 ? 'ลองเข้าสู่ระบบอีกครั้งภายหลัง' : 'ระบบเข้าสู่ระบบไม่พร้อมใช้งาน'
        pending = false; control.disabled = false
      }
    } },
    label('ชื่อผู้ใช้', input({ name: 'username', autocomplete: 'username', required: true, maxlength: 80, autofocus: true })),
    label('รหัสผ่าน', input({ name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    error, submit),
  )))
}

export async function signOut() {
  try { await logout(); window.location.assign('/') }
  catch (error) {
    if (error instanceof ApiError && error.status === 401) window.location.assign('/')
    else window.alert('ออกจากระบบไม่สำเร็จ กรุณาลองอีกครั้ง')
  }
}
