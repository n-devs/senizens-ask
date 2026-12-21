import { render } from '@elitjs/dom'
import { div, main, p, section } from '@elitjs/el'
import { loadCatalog } from './shared/api.ts'
import { action } from './shared/ui.ts'
import { chatStore, chatTitle } from './features/chat/store.ts'
import { composer, resize } from './features/chat/composer.ts'
import { navigation, panel, sources, topbar } from './features/chat/workspace.ts'
import { analysis } from './features/chat/analysis.ts'
import { turn, question, welcome } from './features/chat/turn.ts'

async function start() {
  const catalog = await loadCatalog()
  const store = chatStore(catalog)
  const input = () => document.querySelector<HTMLTextAreaElement>('#input')
  const stream = () => document.querySelector<HTMLElement>('.stream')
  let previous = ''
  let lastChat = store.state.value.current
  function paint() {
    const { current, drawer, collapsed, pending, error, panel: modal } = store.state.value
    const renamed = current.id === lastChat.id && current.title !== lastChat.title
    lastChat = current
    // A full render on blur would remove the button receiving the next click.
    if (renamed) {
      const title = chatTitle(current)
      const heading = document.querySelector<HTMLElement>('.chat-title')!
      heading.title = title
      heading.querySelector('input')!.value = title
      const item = document.querySelector<HTMLElement>('.history-item.selected')
      if (item) {
        item.title = title
        item.setAttribute('aria-label', title)
        item.querySelector('span')!.textContent = title
      }
      return
    }
    const { turns } = current
    const draft = previous.startsWith(current.id + ':') ? (input()?.value ?? '') : ''
    const hadFocus = document.activeElement === input()
    const top = stream()?.scrollTop ?? 0
    const key = current.id + ':' + turns.length + ':' + (pending ?? '')
    render(
      '#app',
      div(
        { className: 'shell' + (collapsed ? ' collapsed' : '') + (drawer ? ' drawer' : '') },
        drawer && action('scrim', 'ปิดแถบเมนู', store.toggle),
        navigation(store),
        main(
          topbar(store),
          div(
            { className: 'stream' },
            div(
              { className: 'layout' },
              section(
                { className: 'thread', 'aria-live': 'polite', 'aria-busy': String(!!pending) },
                !turns.length && !pending && welcome(store),
                turns.map((item, i) => turn(store, item, !pending && i === turns.length - 1)),
                pending &&
                  div(
                    { className: 'turn' },
                    question(pending),
                    p({ className: 'loading' }, 'กำลังตรวจข้อมูล…'),
                  ),
                error &&
                  div(
                    { role: 'alert', className: 'failure' },
                    p('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'),
                    action('chip', 'ลองอีกครั้ง', () => void store.send(error), 'ลองอีกครั้ง'),
                  ),
              ),
              div({ className: 'rail' }, analysis(store), sources(store)),
            ),
          ),
          composer(store, draft),
        ),
        panel(store),
      ),
    )
    const field = input()!
    resize(field)
    if (modal) document.querySelector<HTMLElement>('.close')?.focus()
    else if (drawer) document.querySelector<HTMLElement>('.sidebar .square')?.focus()
    else if (hadFocus) field.focus({ preventScroll: true })
    const viewport = stream()!
    const last = viewport.querySelector<HTMLElement>('.turn:last-of-type')
    viewport.scrollTop = error
      ? viewport.scrollHeight
      : key !== previous && last
        ? last.offsetTop - 22
        : top
    previous = key
  }
  document.addEventListener('keydown', (e) => {
    const { panel, drawer } = store.state.value
    if (e.key === 'Escape') {
      if (panel) store.panel()
      else if (drawer) store.toggle()
    }
    if (e.key === 'Tab' && (panel || drawer)) {
      const scope = panel ? '.sheet' : '.sidebar'
      const elements = [
        ...document.querySelectorAll<HTMLElement>(scope + ' button, ' + scope + ' [tabindex="0"]'),
      ].filter((el) => el.offsetWidth)
      if (document.activeElement === elements.at(e.shiftKey ? 0 : -1)) {
        e.preventDefault()
        elements.at(e.shiftKey ? -1 : 0)?.focus()
      }
    }
  })
  store.state.subscribe(paint)
  paint()
  store.init()
}
void start().catch(() => {
  render(
    '#app',
    div(
      { className: 'loading', role: 'alert' },
      p('ไม่สามารถเปิดผู้ช่วย OT ได้'),
      action('chip', 'โหลดใหม่', () => location.reload(), 'โหลดใหม่'),
    ),
  )
})
