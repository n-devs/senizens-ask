import { button, div, form, span, textarea } from '@elitjs/el'
import { ArrowUp, Brain, X } from 'lucide'
import { maxQuestion, monthLabel } from '../../../../packages/contracts/ask.ts'
import { action, icon } from '../../shared/ui.ts'
import type { Store } from './store.ts'

export function composer(store: Store, draft: string) {
  const { current, pending, config, clearing, memoryNotice } = store.state.value
  const { employee, department, day, month, shift } = current.context
  const context = [
    employee ?? department,
    day ? day + ' ' + monthLabel(month) : null,
    shift ? 'กะ ' + shift : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const send = (input: HTMLTextAreaElement) => {
    if (pending || clearing || !input.value.trim()) return
    const text = input.value
    input.value = ''
    void store.send(text)
  }
  return div(
    { className: 'compose-area' },
    form(
      {
        className: 'composer',
        onSubmit: (event: Event) => {
          event.preventDefault()
          send((event.currentTarget as HTMLFormElement).querySelector('textarea')!)
        },
      },
      textarea({
        id: 'input',
        rows: 1,
        maxlength: maxQuestion,
        'aria-label': 'ถามผู้ช่วย OT',
        placeholder: current.turns.length ? 'ถามต่อเกี่ยวกับ OT หรือวันลา…' : 'พิมพ์คำถามเกี่ยวกับ OT…',
        value: draft,
        onInput: (event: Event) => resize(event.currentTarget as HTMLTextAreaElement),
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault()
            send(e.target as HTMLTextAreaElement)
          }
        },
      }),
      button(
        { className: 'submit', type: 'submit', 'aria-label': 'ส่งคำถาม', disabled: !!pending || !!clearing },
        icon(ArrowUp, 22),
      ),
    ),
    div(
      { className: 'footnote' },
      context && action('scope', 'ล้างบริบทแผนกและวันที่', store.resetContext, context, icon(X, 13)),
      span(config.aiChat ? 'ข้อมูลสมมติ · ใช้ QwenCloud' : 'ข้อมูลสมมติ · คำนวณ OT ในเครื่อง'),
      config.aiMemory && button(
        {
          className: 'scope',
          type: 'button',
          disabled: !!pending || !!clearing,
          title: 'ลบความจำใน ChromaDB ของเบราว์เซอร์นี้',
          onClick: () => {
            if (window.confirm('ล้างความจำข้ามแชตทั้งหมดของเบราว์เซอร์นี้ใน ChromaDB? ประวัติในแท็บนี้จะยังอยู่'))
              void store.forget()
          },
        },
        icon(Brain, 14),
        clearing ? 'กำลังล้าง…' : 'ล้างความจำ',
      ),
      memoryNotice && span({ role: 'status' }, memoryNotice),
    ),
  )
}

export function resize(input: HTMLTextAreaElement) {
  input.style.height = 'auto'
  input.style.height = input.scrollHeight + 'px'
}
