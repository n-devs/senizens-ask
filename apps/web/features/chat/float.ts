import { button, div, span } from '@elitjs/el'
import type { Child } from '@elitjs/core'
import { ChevronDown, ChevronUp, GripVertical, MessageCircle, Minus } from 'lucide'
import { action, icon } from '../../shared/ui.ts'

// The chat floats over the side panel while it is in full view. It can show
// only the composer, the whole conversation, or be minimized to a button.
// The window moves by its grip; the button moves by press-and-drag and snaps
// to the nearest panel edge.
export function createFloat(onChange: () => void) {
  // active: the user has clicked or typed in the composer, which reveals the
  // header (and its drag grip) even before the first message.
  // bx/by place the minimized button, which keeps its own spot apart from the window.
  const state = {
    thread: false,
    minimized: false,
    active: false,
    x: undefined as number | undefined,
    y: undefined as number | undefined,
    bx: undefined as number | undefined,
    by: undefined as number | undefined,
  }
  // The minimized button stays inside the full-view panel, 12px from its edges.
  const bounds = () => {
    const box = document.querySelector('.side-panel')?.getBoundingClientRect()
    return box
      ? { left: box.left + margin, top: box.top + margin, right: box.right - margin, bottom: box.bottom - margin }
      : { left: margin, top: margin, right: innerWidth - margin, bottom: innerHeight - margin }
  }
  const setBubble = (el: HTMLElement, x: number, y: number) => {
    const area = bounds()
    state.bx = Math.round(Math.max(area.left, Math.min(area.right - el.offsetWidth, x)))
    state.by = Math.round(Math.max(area.top, Math.min(area.bottom - el.offsetHeight, y)))
    Object.assign(el.style, { left: state.bx + 'px', top: state.by + 'px', right: 'auto', bottom: 'auto' })
  }
  // On release the button slides to whichever panel edge is closest.
  const snapBubble = (el: HTMLElement) => {
    const area = bounds()
    const box = el.getBoundingClientRect()
    const gaps = {
      left: box.left - area.left,
      right: area.right - box.right,
      top: box.top - area.top,
      bottom: area.bottom - box.bottom,
    }
    const edge = (Object.keys(gaps) as (keyof typeof gaps)[]).reduce((a, b) => (gaps[a] <= gaps[b] ? a : b))
    el.classList.add('snapping')
    setBubble(
      el,
      edge === 'left' ? area.left : edge === 'right' ? area.right - box.width : box.left,
      edge === 'top' ? area.top : edge === 'bottom' ? area.bottom - box.height : box.top,
    )
    setTimeout(() => el.classList.remove('snapping'), 220)
  }
  const margin = 12
  const place = (el: HTMLElement, x: number, y: number) => {
    const box = el.getBoundingClientRect()
    state.x = Math.round(Math.max(margin, Math.min(innerWidth - box.width - margin, x)))
    state.y = Math.round(Math.max(margin, Math.min(innerHeight - box.height - margin, y)))
    Object.assign(el.style, { left: state.x + 'px', top: state.y + 'px', right: 'auto', bottom: 'auto' })
  }
  const float = {
    state,
    toggleThread() {
      state.thread = !state.thread
      onChange()
    },
    minimize() {
      state.minimized = true
      onChange()
    },
    // Revealed in place: re-rendering here would move focus out of the composer.
    activate(event: Event) {
      if (state.active) return
      state.active = true
      ;(event.currentTarget as HTMLElement).querySelector('.float-head')?.removeAttribute('hidden')
    },
    restore() {
      state.minimized = false
      onChange()
    },
    // Opening the conversation for a new question shows its answer arriving.
    showThread() {
      state.thread = true
      state.minimized = false
    },
    // Keep a dragged window on screen after the viewport shrinks or it grows.
    clamp() {
      const el = document.querySelector<HTMLElement>('.float-chat')
      if (!el) return
      if (state.minimized) {
        if (state.bx !== undefined && state.by !== undefined) setBubble(el, state.bx, state.by)
      } else if (state.x !== undefined && state.y !== undefined) place(el, state.x, state.y)
    },
    // Press and hold to drag the minimized button; a plain click restores the window.
    bubble(): Child {
      let moved = false
      return button(
        {
          className: 'float-restore',
          type: 'button',
          'aria-label': 'เปิดหน้าต่างแชต',
          title: 'คลิกเพื่อเปิด · กดค้างแล้วลากเพื่อย้าย',
          onPointerDown: (event: PointerEvent) => {
            if (event.button !== 0) return
            const handle = event.currentTarget as HTMLElement
            const el = handle.closest<HTMLElement>('.float-chat')!
            const box = el.getBoundingClientRect()
            const dx = event.clientX - box.left
            const dy = event.clientY - box.top
            moved = false
            handle.setPointerCapture(event.pointerId)
            handle.onpointermove = (move: PointerEvent) => {
              if (!moved && Math.hypot(move.clientX - event.clientX, move.clientY - event.clientY) < 4) return
              if (!moved) document.documentElement.classList.add('dragging')
              moved = true
              setBubble(el, move.clientX - dx, move.clientY - dy)
            }
            handle.onpointerup = handle.onpointercancel = () => {
              handle.onpointermove = handle.onpointerup = handle.onpointercancel = null
              document.documentElement.classList.remove('dragging')
              if (moved) snapBubble(el)
            }
          },
          onClick: () => {
            if (moved) moved = false
            else float.restore()
          },
        },
        icon(MessageCircle, 19),
      )
    },
    grip(): Child {
      return span({
        className: 'float-grip',
        role: 'button',
        'aria-label': 'ลากเพื่อย้ายหน้าต่างแชต',
        title: 'กดค้างแล้วลากเพื่อย้าย',
        onPointerDown: (event: PointerEvent) => {
          if (event.button !== 0) return
          event.preventDefault()
          const handle = event.currentTarget as HTMLElement
          const el = handle.closest<HTMLElement>('.float-chat')!
          const box = el.getBoundingClientRect()
          const dx = event.clientX - box.left
          const dy = event.clientY - box.top
          handle.setPointerCapture(event.pointerId)
          document.documentElement.classList.add('dragging')
          handle.onpointermove = (move: PointerEvent) => place(el, move.clientX - dx, move.clientY - dy)
          handle.onpointerup = handle.onpointercancel = () => {
            handle.onpointermove = handle.onpointerup = handle.onpointercancel = null
            document.documentElement.classList.remove('dragging')
          }
        },
      }, icon(GripVertical, 16))
    },
  }
  return float
}
export type Float = ReturnType<typeof createFloat>

export function floatView(float: Float, conversation: boolean, thread: Child, input: Child) {
  const { minimized, x, y, bx, by } = float.state
  if (minimized)
    return div(
      { className: 'float-chat minimized', style: bx !== undefined && by !== undefined ? `left:${bx}px;top:${by}px` : '' },
      float.bubble(),
    )
  const style = x !== undefined && y !== undefined ? `left:${x}px;top:${y}px` : ''
  const open = conversation && float.state.thread
  return div(
    {
      className: 'float-chat' + (open ? ' open' : ''),
      style,
      role: 'dialog',
      'aria-label': 'แชต',
      onClick: float.activate,
      onInput: float.activate,
    },
    div(
      { className: 'float-head', hidden: !conversation && !float.state.active },
      action('square', 'ย่อหน้าต่างแชต', float.minimize, icon(Minus, 16)),
      conversation &&
        action('square', open ? 'ซ่อนบทสนทนา' : 'แสดงบทสนทนา', float.toggleThread, icon(open ? ChevronDown : ChevronUp, 16)),
      float.grip(),
    ),
    open && thread,
    input,
  )
}
