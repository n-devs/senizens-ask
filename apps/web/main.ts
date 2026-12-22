import { render } from '@elitjs/dom'
import { div, main, p, section } from '@elitjs/el'
import { ApiError, loadCatalog, me } from './shared/api.ts'
import { action } from './shared/ui.ts'
import { chatStore, chatTitle } from './features/chat/store.ts'
import { composer, resize } from './features/chat/composer.ts'
import { navigation, panel, topbar, type Tool } from './features/chat/workspace.ts'
import { createDock, dockView } from './features/chat/dock.ts'
import { applyWidths, resizer } from './features/chat/resize.ts'
import { createFloat, floatView } from './features/chat/float.ts'
import { turn, question, home } from './features/chat/turn.ts'
import { showLogin } from './features/auth/login.ts'
import { showAdmin } from './features/auth/admin.ts'
import { showSystemSettings } from './features/auth/settings.ts'
import type { UserProfile } from '../../packages/contracts/auth.ts'
import { pluginManifest, pluginHref, type PluginId } from '../../packages/contracts/plugins.ts'
import { showPlugins } from './features/plugins/catalog.ts'
import { showTimeAttendance } from './features/time-attendance/page.ts'
import { showRoster } from './features/roster/page.ts'
import { showLeave } from './features/leave/page.ts'
import { showKnowledge } from './features/knowledge/page.ts'
import { showSkills } from './features/skills/page.ts'
import { showAgents } from './features/agents/page.ts'
import { showInstructions } from './features/instructions/page.ts'
import { databasePlugins, showDatabase } from './features/databases/page.ts'

async function start() {
  // Plugin pages opened inside the side-panel tabs hide their own page chrome.
  if (new URLSearchParams(location.search).has('embed')) document.documentElement.classList.add('embedded')
  let user: UserProfile
  try { user = (await me()).user }
  catch (error) {
    if (error instanceof ApiError && error.status === 401) { showLogin(); return }
    throw error
  }
  const params = new URLSearchParams(location.search)
  // Old bookmarks resolve to the corresponding plugin, not a separate app.
  if (params.get('app') === 'settings') { location.replace(pluginHref('system-settings')); return }
  if (params.get('app') === 'accounts') { location.replace(pluginHref('account-manager')); return }
  if (params.has('plugins')) { await showPlugins(user, pluginManifest(params.get('plugin'))?.id); return }
  const catalog = await loadCatalog()
  const active = catalog.activePlugins ?? []
  const plugin = pluginManifest(params.get('plugin'))
  if (plugin) {
    if (!active.includes(plugin.id)) { await showPlugins(user, plugin.id); return }
    if (plugin.id === 'account-manager') { await showAdmin(user); return }
    if (plugin.id === 'skill-system') { await showSkills(user); return }
    if (plugin.id === 'agent-system') { await showAgents(user); return }
    if (plugin.id === 'instructions-system') { await showInstructions(user); return }
    if (plugin.id === 'system-settings') { await showSystemSettings(user); return }
    if (plugin.id === 'time-attendance') { await showTimeAttendance(user); return }
    if (plugin.id === 'roster-management') { await showRoster(user); return }
    if (plugin.id === 'leave-management') { await showLeave(user); return }
    if (plugin.id === 'knowledge-base') { await showKnowledge(user); return }
    const database = databasePlugins[plugin.id]
    if (database) { await showDatabase(database, user); return }
  }
  const store = chatStore(catalog)
  const agentPlugin = pluginManifest(params.get('agentPlugin'))
  if (agentPlugin && active.includes(agentPlugin.id)) store.selectPlugin(agentPlugin.id)
  const input = () => document.querySelector<HTMLTextAreaElement>('#input')
  const stream = () => document.querySelector<HTMLElement>('.stream')
  // The side panel starts closed; the toolbar button opens it.
  const dock = createDock(() => paint())
  const wide = () => matchMedia('(min-width: 1101px)').matches
  const openTool = (tool: Tool) => (wide() ? dock.open(tool) : store.panel(tool))
  const openPluginView = (id: PluginId) => { if (wide()) { dock.open(`plugin:${id}`); if (!dock.state.expanded) dock.expand() } else location.href = pluginHref(id) }
  const float = createFloat(() => paint())
  addEventListener('resize', () => {
    dock.syncFrames()
    float.clamp()
  })
  // Full view only exists while the side panel is visible (wide screens).
  matchMedia('(min-width: 1101px)').addEventListener('change', () => paint())
  applyWidths()
  let lastPending: string | undefined
  let previous = ''
  let lastChat = store.state.value.current
  function paint() {
    const { current, drawer, collapsed, pending, error, accessDenied, panel: modal } = store.state.value
    const renamed = current.id === lastChat.id && current.title !== lastChat.title
    lastChat = current
    // A full render on blur would remove the button receiving the next click.
    if (renamed && document.querySelector('.chat-title')) {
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
    const empty = !turns.length && !pending && !error
    const full = dock.state.open && dock.state.expanded && wide()
    // A question sent from the floating composer opens its conversation.
    if (pending && pending !== lastPending) float.showThread()
    lastPending = pending
    const thread = (className: string) =>
      div(
        { className },
        section(
          { className: 'thread', 'aria-live': 'polite', 'aria-busy': String(!!pending) },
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
              p(accessDenied ? 'คำถามนี้อยู่นอกขอบเขตสิทธิ์ของคุณ' : 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'),
              !accessDenied && action('chip', 'ลองอีกครั้ง', () => void store.send(error), 'ลองอีกครั้ง'),
            ),
        ),
      )
    render(
      '#app',
      div(
        {
          className: 'shell' + (collapsed ? ' collapsed' : '') + (drawer ? ' drawer' : '') +
            (dock.state.open ? ' with-panel' : '') + (full ? ' dock-expanded' : ''),
        },
        drawer && action('scrim', 'ปิดแถบเมนู', store.toggle),
        navigation(store, openTool, openPluginView),
        !collapsed && resizer('side', dock.syncFrames),
        !full && main(
          { className: 'workspace' },
          topbar(store, dock.state.open, dock.toggle, openTool),
          empty
            ? div({ className: 'stream home-stream' }, home(store, composer(store, draft, 'home')))
            : [thread('stream'), composer(store, draft)],
        ),
        dock.state.open && !full && resizer('dock', dock.syncFrames),
        dock.state.open && dockView(store, dock, full),
        full && floatView(float, !empty, thread('stream float-thread'), composer(store, draft, 'mini')),
        panel(store),
      ),
    )
    dock.syncFrames()
    float.clamp()
    const field = input()
    if (field) resize(field)
    if (modal) document.querySelector<HTMLElement>('.close')?.focus()
    else if (drawer) document.querySelector<HTMLElement>('.sidebar .square.mobile')?.focus()
    else if (hadFocus) field?.focus({ preventScroll: true })
    const viewport = stream()
    const last = viewport?.querySelector<HTMLElement>('.turn:last-of-type')
    if (viewport && !empty)
      viewport.scrollTop = error
        ? viewport.scrollHeight
        : key !== previous && last
          ? last.offsetTop - 22
          : top
    previous = key
  }
  document.addEventListener('keydown', (e) => {
    const { panel, drawer } = store.state.value
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyN') {
      e.preventDefault()
      if (!store.state.value.pending) store.start()
      return
    }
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
