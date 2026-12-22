import { button, div, form, label, option, select, small, span, textarea } from '@elitjs/el'
import { ArrowUp, Brain, CalendarDays, ChevronDown, Folder, ShieldCheck, X } from 'lucide'
import { maxQuestion, monthLabel } from '../../../../packages/contracts/ask.ts'
import { action, icon } from '../../shared/ui.ts'
import { isAdministrator } from '../../../../packages/contracts/auth.ts'
import type { Store } from './store.ts'
import { pluginManifest, type PluginId } from '../../../../packages/contracts/plugins.ts'

// "home" sits on the empty-state screen, "mini" is the one-row floating composer.
export function composer(store: Store, draft: string, variant: 'chat' | 'home' | 'mini' = 'chat') {
  const home = variant === 'home'
  const mini = variant === 'mini'
  const { current, pending, config, clearing, memoryNotice, user, activePlugins, selectedPlugin } = store.state.value
  void activePlugins
  const admin = isAdministrator(user?.role)
  const attendance = !admin
  const { employee, department, day, month, shift } = current.context
  const context = [
    employee ?? department,
    day ? day + ' ' + monthLabel(month) : null,
    shift ? 'กะ ' + shift : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const busy = !!pending || !!clearing
  const send = (input: HTMLTextAreaElement) => {
    if (busy || !input.value.trim()) return
    const text = input.value
    input.value = ''
    void store.send(text)
  }
  return div(
    { className: 'compose-area' + (home ? ' home-compose' : '') + (mini ? ' mini-compose' : '') },
    form(
      {
        className: 'composer',
        onSubmit: (event: Event) => {
          event.preventDefault()
          send((event.currentTarget as HTMLFormElement).querySelector('textarea')!)
        },
      },
      !mini && div(
        { className: 'composer-context' },
        span({ className: 'context-chip', title: user?.agent.scope }, icon(Folder, 15), user?.agent.name ?? 'ผู้ช่วย OT'),
        !admin && attendance && action(
          'context-chip',
          'เลือกเดือนที่ต้องการถาม',
          () => store.panel('period'),
          icon(CalendarDays, 15),
          monthLabel(month, true),
          icon(ChevronDown, 13),
        ),
        context && action('context-chip scope', 'ล้างบริบทแผนกและวันที่', store.resetContext, context, icon(X, 13)),
        !admin && config.aiMemory && button(
          {
            className: 'context-chip memory',
            type: 'button',
            disabled: busy,
            title: 'ลบความจำใน ChromaDB ของเบราว์เซอร์นี้',
            onClick: () => {
              if (window.confirm('ล้างความจำข้ามแชตของ Agent ในขอบเขตสิทธิ์ปัจจุบัน? ประวัติในแท็บนี้จะยังอยู่'))
                void store.forget()
            },
          },
          icon(Brain, 14),
          clearing ? 'กำลังล้าง…' : 'ล้างความจำ',
        ),
      ),
      div({ className: 'composer-box' }, textarea({
        id: 'input',
        rows: home ? 2 : 1,
        maxlength: maxQuestion,
        'aria-label': selectedPlugin ? 'ถาม ' + pluginManifest(selectedPlugin)?.name : 'ถาม Personal AI Agent',
        placeholder: selectedPlugin
          ? 'ถามเกี่ยวกับ ' + pluginManifest(selectedPlugin)?.name + '…'
          : admin
          ? 'ถามเกี่ยวกับระบบ บัญชี หรือ Plugins ที่เปิดใช้งาน…'
          : current.turns.length
            ? mini ? 'ถามต่อ…' : 'ถามต่อเกี่ยวกับ OT หรือวันลา…'
            : 'ถามอะไรก็ได้เกี่ยวกับ OT วันลา หรือตารางเวร…',
        value: draft,
        onInput: (event: Event) => resize(event.currentTarget as HTMLTextAreaElement),
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault()
            send(e.target as HTMLTextAreaElement)
          }
        },
      }),
      div(
        { className: 'composer-bar' },
        !!activePlugins?.length && label(
          { className: 'mode-picker', title: 'เลือก Plugin สำหรับข้อความ' },
          icon(ShieldCheck, 15),
          select(
            {
              'aria-label': 'เลือก Plugin สำหรับข้อความ',
              disabled: busy,
              onChange: (event: Event) =>
                store.selectPlugin(((event.currentTarget as HTMLSelectElement).value || undefined) as PluginId | undefined),
            },
            option({ value: '', selected: !selectedPlugin }, 'อัตโนมัติ'),
            activePlugins.map((id) => option({ value: id, selected: selectedPlugin === id }, pluginManifest(id)?.name)),
          ),
          icon(ChevronDown, 13),
        ),
        span(
          { className: 'model-label' + (config.aiChat ? ' live' : '') },
          span({ className: 'status-dot' }),
          config.aiChat ? 'AI Agent' : 'คำนวณในเครื่อง',
        ),
        button(
          { className: 'submit', type: 'submit', 'aria-label': 'ส่งคำถาม', disabled: busy },
          icon(ArrowUp, 18),
        ),
      )),
    ),
    !mini && small(
      memoryNotice ? { className: 'compose-note', role: 'status' } : { className: 'compose-note' },
      memoryNotice ?? (admin ? 'ไม่ต้องส่งรหัสผ่านในแชต · การแก้ไขต้องยืนยัน' : 'ข้อมูลสมมติ · ตรวจตัวเลขกับตารางก่อนใช้'),
    ),
  )
}

export function resize(input: HTMLTextAreaElement) {
  input.style.height = 'auto'
  input.style.height = input.scrollHeight + 'px'
}
