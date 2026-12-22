import { aside, div, h2, input, label, p, small, span, strong } from '@elitjs/el'
import {
  BookOpen,
  Bot,
  Boxes,
  Leaf,
  ScrollText,
  Zap,
  Bookmark,
  CalendarDays,
  CalendarClock,
  CalendarRange,
  CalendarOff,
  ChevronRight,
  CircleAlert,
  Database,
  FileText,
  Maximize2,
  MessageCircle,
  Minimize2,
  PanelRight,
  Plus,
  Puzzle,
  Search,
  Settings,
  Sparkles,
  Users,
  X,
  type IconNode,
} from 'lucide'
import { action, icon } from '../../shared/ui.ts'
import { chatTitle, type Store } from './store.ts'
import { toolContent, type Tool } from './workspace.ts'
import { fullData, isAdministrator } from '../../../../packages/contracts/auth.ts'
import { pluginHref, pluginManifest, pluginsHref, type PluginId } from '../../../../packages/contracts/plugins.ts'

// The right-hand dock works like a small tab browser: "+" opens a launcher tab,
// and opening a tool or plugin from the launcher turns that tab into it.
export type TabKind = 'home' | Tool | 'marketplace' | `plugin:${PluginId}`
type Tab = { id: number; kind: TabKind }

const pluginSymbols: Record<PluginId, IconNode> = {
  'account-manager': Users,
  'skill-system': Sparkles,
  'agent-system': Bot,
  'instructions-system': ScrollText,
  'system-settings': Settings,
  'time-attendance': CalendarClock,
  'roster-management': CalendarRange,
  'leave-management': CalendarOff,
  'knowledge-base': BookOpen,
  'postgres-ui': Database,
  'mongodb-ui': Leaf,
  'redis-ui': Zap,
  'chromadb-ui': Boxes,
}
const tools: Record<Tool | 'home' | 'marketplace', { title: string; symbol: IconNode }> = {
  home: { title: 'แท็บใหม่', symbol: FileText },
  sources: { title: 'แหล่งข้อมูล', symbol: Database },
  saved: { title: 'บันทึกไว้', symbol: Bookmark },
  period: { title: 'เลือกเดือน', symbol: CalendarDays },
  analysis: { title: 'บทวิเคราะห์ AI', symbol: Sparkles },
  marketplace: { title: 'Plugins', symbol: Puzzle },
}
const pluginOf = (kind: TabKind) => (kind.startsWith('plugin:') ? (kind.slice(7) as PluginId) : undefined)

function describe(kind: TabKind) {
  const plugin = pluginOf(kind)
  if (!plugin) return tools[kind as keyof typeof tools]
  return { title: pluginManifest(plugin)?.name ?? plugin, symbol: pluginSymbols[plugin] }
}

// Plugin pages load in an iframe in embedded mode (no sidebar or page header).
function frameSource(kind: TabKind) {
  const plugin = pluginOf(kind)
  if (kind === 'marketplace') return pluginsHref + '&embed=1'
  if (plugin) return pluginHref(plugin) + '&embed=1'
}

export function createDock(onChange: () => void) {
  let seq = 1
  const state = { open: false, expanded: false, tabs: [{ id: 1, kind: 'home' }] as Tab[], active: 1 }
  const frames = new Map<number, { src: string; el: HTMLIFrameElement }>()
  const activeTab = () => state.tabs.find((tab) => tab.id === state.active)!
  const dropFrame = (id: number) => {
    frames.get(id)?.el.remove()
    frames.delete(id)
  }
  const dock = {
    state,
    activeTab,
    toggle() {
      state.open = !state.open
      if (!state.open) state.expanded = false
      onChange()
    },
    expand() {
      state.expanded = !state.expanded
      onChange()
    },
    add() {
      const tab: Tab = { id: ++seq, kind: 'home' }
      state.tabs.push(tab)
      state.active = tab.id
      state.open = true
      onChange()
    },
    select(id: number) {
      state.active = id
      onChange()
    },
    close(id: number) {
      const index = state.tabs.findIndex((tab) => tab.id === id)
      if (index < 0) return
      dropFrame(id)
      state.tabs.splice(index, 1)
      if (!state.tabs.length) {
        state.tabs.push({ id: ++seq, kind: 'home' })
        state.open = false
        state.expanded = false
      }
      if (state.active === id || !state.tabs.some((tab) => tab.id === state.active))
        state.active = state.tabs[Math.min(index, state.tabs.length - 1)].id
      onChange()
    },
    open(kind: TabKind) {
      state.open = true
      const existing = state.tabs.find((tab) => tab.kind === kind)
      const current = activeTab()
      if (existing) state.active = existing.id
      else if (current.kind === 'home') {
        dropFrame(current.id)
        current.kind = kind
      } else {
        const tab: Tab = { id: ++seq, kind }
        state.tabs.push(tab)
        state.active = tab.id
      }
      onChange()
    },
    // Iframes live outside the re-rendered #app so plugin pages keep their state
    // across renders; they are positioned over the active tab's slot.
    syncFrames() {
      let host = document.getElementById('dock-frames')
      if (!host) {
        host = document.createElement('div')
        host.id = 'dock-frames'
        document.body.append(host)
      }
      const slot = document.querySelector<HTMLElement>('.dock-frame-slot')
      const box = slot?.getBoundingClientRect()
      const visible = !!box && box.width > 0 && box.height > 0
      Object.assign(host.style, visible
        ? { display: 'block', left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' }
        : { display: 'none' })
      const tab = activeTab()
      const src = frameSource(tab.kind)
      if (src && !frames.has(tab.id)) {
        const el = document.createElement('iframe')
        el.src = src
        el.title = describe(tab.kind).title
        host.append(el)
        frames.set(tab.id, { src, el })
      }
      for (const [id, frame] of frames) frame.el.hidden = id !== tab.id
    },
  }
  return dock
}
export type Dock = ReturnType<typeof createDock>

type Tile = { label: string; detail: string; symbol: IconNode; kind: TabKind }

function tile(dock: Dock, { label: name, detail, symbol, kind }: Tile, className = 'open-tile') {
  return div(
    { className: 'open-item', 'data-search': (name + ' ' + detail).toLowerCase() },
    span({ className }, icon(symbol, 20)),
    div(strong(name), small(detail)),
    action('open-button', 'เปิด ' + name, () => dock.open(kind), 'เปิด'),
  )
}

function launcher(store: Store, dock: Dock) {
  const { catalog, config, user, activePlugins } = store.state.value
  const active = activePlugins ?? []
  void active
  const attendance = !user || !isAdministrator(user.role)
  const tiles = [
    attendance && { label: 'แหล่งข้อมูล', detail: catalog.sources.length + ' ไฟล์ · สแกนนิ้ว ตารางเวร ใบลา', symbol: Database, kind: 'sources' },
    attendance && { label: 'เลือกเดือน', detail: 'สรุป OT รายเดือน', symbol: CalendarDays, kind: 'period' },
    attendance && (!user || fullData(user.role)) && { label: 'บทวิเคราะห์ AI', detail: 'ยอดรวมรายแผนกจาก Qwen Code', symbol: Sparkles, kind: 'analysis' },
    config.bookmarks && { label: 'บันทึกไว้', detail: 'บทสนทนาที่บุ๊กมาร์ก', symbol: Bookmark, kind: 'saved' },
  ].filter((item): item is Tile => !!item)
  const plugins: Tile[] = active.map((id) => ({
    label: pluginManifest(id)?.name ?? id,
    detail: pluginManifest(id)?.category ?? '',
    symbol: pluginSymbols[id],
    kind: `plugin:${id}` as const,
  }))
  const filter = (event: Event) => {
    const needle = (event.target as HTMLInputElement).value.trim().toLowerCase()
    document.querySelectorAll<HTMLElement>('.side-panel .open-item').forEach((item) => {
      item.hidden = !!needle && !item.dataset.search!.includes(needle)
    })
  }
  return div(
    { className: 'panel-body' },
    label({ className: 'panel-search' }, icon(Search, 17),
      input({ type: 'search', placeholder: 'ค้นหาแหล่งข้อมูลหรือ Plugin', 'aria-label': 'ค้นหาในแผง', onInput: filter })),
    !!tiles.length && div({ className: 'panel-section' }, h2('เปิด'), div({ className: 'open-grid' }, tiles.map((item) => tile(dock, item)))),
    user && div(
      { className: 'panel-section' },
      div({ className: 'row' }, h2('App plugins'),
        action('link', 'ดู Plugins ทั้งหมด', () => dock.open('marketplace'), 'ดูทั้งหมด', icon(ChevronRight, 14))),
      plugins.length
        ? div({ className: 'open-grid' }, plugins.map((item, i) => tile(dock, item, 'open-tile app c' + (i % 4))))
        : p({ className: 'empty' }, 'ยังไม่มี Plugin ที่เปิดใช้งาน'),
    ),
    attendance && div(
      { className: 'warning' },
      strong(icon(CircleAlert, 16), 'จุดที่ควรตรวจสอบ'),
      p('เวลาสแกนและวันลาอย่างเดียวยืนยันไม่ได้ว่าใครเข้าเวรแทนใคร'),
    ),
  )
}

export function dockView(store: Store, dock: Dock, expanded: boolean) {
  const { tabs } = dock.state
  const current = dock.activeTab()
  const chat = chatTitle(store.state.value.current)
  return aside(
    { className: 'side-panel', 'aria-label': 'แผงเครื่องมือ' },
    div(
      { className: 'panel-tabs' },
      div(
        { className: 'tab-strip', role: 'tablist' },
        // In full view the conversation itself is the first tab; picking it leaves full view.
        expanded && div(
          { className: 'dock-tab chat-tab' },
          action('tab-main', 'กลับไปที่บทสนทนา', dock.expand, icon(MessageCircle, 14), span(chat)),
        ),
        tabs.map((tab) => {
          const { title, symbol } = describe(tab.kind)
          return div(
            { className: 'dock-tab' + (tab.id === current.id ? ' active' : '') },
            action('tab-main', title, () => dock.select(tab.id), icon(symbol, 14), span(title)),
            action('tab-close', 'ปิด ' + title, () => dock.close(tab.id), icon(X, 13)),
          )
        }),
        action('square add-tab', 'แท็บใหม่', dock.add, icon(Plus, 16)),
      ),
      expanded
        ? action('exit-full', 'ออกจากมุมมองเต็ม', dock.expand, icon(Minimize2, 14), 'ออกจากมุมมองเต็ม')
        : [
            action('square', 'มุมมองเต็ม', dock.expand, icon(Maximize2, 15)),
            action('square', 'ซ่อนแผงด้านขวา', dock.toggle, icon(PanelRight, 17)),
          ],
    ),
    current.kind === 'home'
      ? launcher(store, dock)
      : frameSource(current.kind)
        ? div({ className: 'dock-frame-slot' }, p({ className: 'loading' }, 'กำลังโหลด Plugin…'))
        : div({ className: 'panel-body tool-body' }, toolContent(store, current.kind as Tool)),
  )
}
