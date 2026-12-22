import { div } from '@elitjs/el'

// Drag handles in the gaps between the sidebar, the chat card and the side panel.
// Widths are stored as CSS variables on <html> so re-renders keep them.
export type Pane = 'side' | 'dock'

const key = 'senizens.pane-widths'
const minWorkspace = 380
const limits: Record<Pane, [number, number]> = { side: [200, 440], dock: [320, 1600] }
const variables: Record<Pane, string> = { side: '--side', dock: '--dock' }
const panes: Record<Pane, string> = { side: '.sidebar', dock: '.side-panel' }

let widths: Partial<Record<Pane, number>> = {}
try {
  widths = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}
} catch {
  /* Storage may be disabled. */
}

export function applyWidths() {
  for (const pane of ['side', 'dock'] as Pane[]) {
    const width = widths[pane]
    if (width) document.documentElement.style.setProperty(variables[pane], width + 'px')
    else document.documentElement.style.removeProperty(variables[pane])
  }
}

function save() {
  try {
    localStorage.setItem(key, JSON.stringify(widths))
  } catch {
    /* Storage may be disabled. */
  }
}

const widthOf = (pane: Pane) => document.querySelector<HTMLElement>(panes[pane])?.offsetWidth ?? 0

// Keep the chat card at least minWorkspace wide whatever the other pane is.
function clampWidth(pane: Pane, value: number) {
  const shell = document.querySelector<HTMLElement>('.shell')
  const other = widthOf(pane === 'side' ? 'dock' : 'side')
  const room = (shell?.clientWidth ?? innerWidth) - other - minWorkspace - 24
  const [min, max] = limits[pane]
  return Math.round(Math.max(min, Math.min(max, room, value)))
}

function setWidth(pane: Pane, value: number | undefined, onResize: () => void) {
  widths[pane] = value === undefined ? undefined : clampWidth(pane, value)
  applyWidths()
  onResize()
}

export function resizer(pane: Pane, onResize: () => void) {
  const label = pane === 'side' ? 'ปรับความกว้างแถบเมนู' : 'ปรับความกว้างแผงด้านขวา'
  // Dragging right widens the sidebar but narrows the right-hand panel.
  const direction = pane === 'side' ? 1 : -1
  return div({
    className: 'resizer ' + pane,
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-label': label,
    title: label + ' (ดับเบิลคลิกเพื่อคืนค่าเดิม)',
    tabindex: 0,
    onPointerDown: (event: PointerEvent) => {
      if (event.button !== 0) return
      event.preventDefault()
      const handle = event.currentTarget as HTMLElement
      const startX = event.clientX
      const startWidth = widthOf(pane)
      handle.setPointerCapture(event.pointerId)
      document.documentElement.classList.add('resizing')
      handle.onpointermove = (move: PointerEvent) =>
        setWidth(pane, startWidth + direction * (move.clientX - startX), onResize)
      const finish = () => {
        handle.onpointermove = null
        handle.onpointerup = handle.onpointercancel = null
        document.documentElement.classList.remove('resizing')
        save()
      }
      handle.onpointerup = handle.onpointercancel = finish
    },
    onDblClick: () => {
      setWidth(pane, undefined, onResize)
      save()
    },
    onKeyDown: (event: KeyboardEvent) => {
      const step = event.key === 'ArrowRight' ? 16 : event.key === 'ArrowLeft' ? -16 : 0
      if (!step) return
      event.preventDefault()
      setWidth(pane, widthOf(pane) + direction * step, onResize)
      save()
    },
  })
}
