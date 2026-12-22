import { aside, div, h1, h2, header, input, label, p, small, span, strong } from '@elitjs/el'
import {
  Bookmark,
  BookmarkCheck,
  CalendarDays,
  CalendarClock,
  CalendarRange,
  CalendarOff,
  ChevronRight,
  CircleAlert,
  Database,
  FileCheck2,
  Fingerprint,
  Menu,
  PanelLeft,
  PanelRight,
  CirclePlus,
  CircleHelp,
  Pencil,
  Sparkles,
  Bot,
  ScrollText,
  X,
  LogOut,
  Puzzle,
} from 'lucide'
import { monthLabel, numberText } from '../../../../packages/contracts/ask.ts'
import { action, brand, grid, icon } from '../../shared/ui.ts'
import { chatTitle, type Store } from './store.ts'
import { analysis, analysisLink } from './analysis.ts'
import { fullData, isAdministrator, roleLabels } from '../../../../packages/contracts/auth.ts'
import { pluginsHref, type PluginId } from '../../../../packages/contracts/plugins.ts'
import { signOut } from '../auth/login.ts'

function chatList(store: Store, saved = false) {
  const { session, current, config } = store.state.value
  const chats = session.chats.filter((c) => c.turns.length && (!saved || c.saved))
  return chats.length
    ? chats.map((c) => {
        const title = chatTitle(c)
        return action(
          'history-item' + (c.id === current.id ? ' selected' : ''),
          title,
          () => store.open(c.id),
          span(title),
          config.bookmarks && c.saved && icon(BookmarkCheck, 16),
        )
      })
    : p(
        { className: 'empty' },
        saved ? 'กดไอคอนบุ๊กมาร์กที่มุมขวาบนเพื่อบันทึกบทสนทนาในแท็บนี้' : 'บทสนทนาใหม่จะแสดงที่นี่',
      )
}

export function navigation(store: Store, openTool: (tool: Tool) => void, openPluginView: (plugin: PluginId) => void) {
  const { catalog, drawer, config, user, activePlugins } = store.state.value
  const attendance = !activePlugins || !isAdministrator(user?.role)
  const close = () => { if (drawer) store.toggle() }
  return aside(
    { className: 'sidebar', 'aria-label': 'เมนูหลัก' },
    div(
      { className: 'row sidebar-top' },
      brand(),
      action('square desktop', 'ย่อเมนู', store.toggle, icon(PanelLeft, 18)),
      drawer && action('square mobile', 'ปิดเมนู', store.toggle, icon(X, 18)),
    ),
    div(
      { className: 'links' },
      action('nav-link', 'เริ่มบทสนทนาใหม่', () => { close(); store.start() }, icon(CirclePlus, 18), span('บทสนทนาใหม่'), small({ className: 'kbd' }, 'Alt+N')),
      config.bookmarks && action('nav-link', 'บันทึกไว้', () => { close(); openTool('saved') }, icon(Bookmark, 18), span('บันทึกไว้')),
      user && action('nav-link', 'Plugin Marketplace', () => { location.href = pluginsHref }, icon(Puzzle, 18), span('Plugin Marketplace'),
        small({ className: 'kbd' }, String(activePlugins?.length ?? 0))),
      activePlugins?.includes('time-attendance') && action('nav-link', 'Time Attendance System', () => { close(); openPluginView('time-attendance') }, icon(CalendarClock, 18), span('Time Attendance')),
      activePlugins?.includes('roster-management') && action('nav-link', 'Roster Management System', () => { close(); openPluginView('roster-management') }, icon(CalendarRange, 18), span('Roster Management')),
      activePlugins?.includes('leave-management') && action('nav-link', 'Leave Management System', () => { close(); openPluginView('leave-management') }, icon(CalendarOff, 18), span('Leave Management')),
      activePlugins?.includes('skill-system') && action('nav-link', 'Skill System', () => { close(); openPluginView('skill-system') }, icon(Sparkles, 18), span('Skill System')),
      activePlugins?.includes('agent-system') && action('nav-link', 'Agent System', () => { close(); openPluginView('agent-system') }, icon(Bot, 18), span('Agent System')),
      activePlugins?.includes('instructions-system') && action('nav-link', 'Instructions System', () => { close(); openPluginView('instructions-system') }, icon(ScrollText, 18), span('Instructions System')),
      attendance && action(
        'nav-link', 'แหล่งข้อมูล', () => { close(); openTool('sources') }, icon(Database, 18), span('แหล่งข้อมูล'),
        small({ className: 'kbd' }, String(catalog.sources.length)),
      ),
      attendance && (!user || fullData(user.role) || isAdministrator(user.role)) && analysisLink(() => { close(); openTool('analysis') }),
    ),
    div({ className: 'history' }, div({ className: 'history-head' }, span('รายการสนทนา')), chatList(store)),
    div(
      { className: 'profile' },
      span({ className: 'avatar' }, (user?.name ?? 'N').slice(0, 1).toUpperCase()),
      div(strong(user?.name ?? 'Nutthapat'), small(user ? roleLabels[user.role] : 'ผู้บริหาร · โหมดสาธิต')),
      user && action('square', 'ออกจากระบบ', () => void signOut(), icon(LogOut, 17)),
    ),
  )
}

export function topbar(store: Store, side: boolean, toggleSide: () => void, openTool: (tool: Tool) => void) {
  const { current, collapsed, pending, config, user, activePlugins } = store.state.value
  const help = !activePlugins || !isAdministrator(user?.role)
  const title = chatTitle(current)
  const bookmarkLabel = current.saved ? 'ยกเลิกบันทึก' : 'บันทึกบทสนทนา'
  return header(
    { className: 'topbar' },
    collapsed && action('square desktop', 'ขยายเมนู', store.toggle, icon(PanelLeft, 18)),
    action('square mobile', 'เปิดเมนู', store.toggle, icon(Menu, 20)),
    h1(
      !current.turns.length ? null : !config.editChatTitle ? span({ title }, title) : label(
        { className: 'chat-title', title },
        input({
          'aria-label': 'แก้ไขชื่อบทสนทนา',
          value: title,
          disabled: !!pending,
          onFocus: (event: Event) => (event.target as HTMLInputElement).select(),
          onKeyDown: (event: KeyboardEvent) => {
            if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return
            event.preventDefault()
            const field = event.target as HTMLInputElement
            if (event.key === 'Escape') field.value = chatTitle(store.state.value.current)
            field.blur()
          },
          onBlur: (event: Event) => {
            const field = event.target as HTMLInputElement
            field.value = field.value.trim() || chatTitle(store.state.value.current)
            store.rename(field.value)
          },
        }),
        icon(Pencil, 14),
      ),
    ),
    config.bookmarks && current.turns.length
      ? action(
          'square' + (current.saved ? ' marked' : ''),
          bookmarkLabel,
          store.bookmark,
          icon(current.saved ? BookmarkCheck : Bookmark, 18),
        )
      : null,
    help && action('square', 'ข้อมูลและวิธีคำนวณ', () => openTool('sources'), icon(CircleHelp, 18)),
    !side && action('square wide', 'เปิดแผงด้านขวา', toggleSide, icon(PanelRight, 18)),
  )
}

export function sources(store: Store, full = false) {
  const { catalog } = store.state.value
  const symbols = [Fingerprint, CalendarDays, FileCheck2]
  return div(
    { className: full ? 'source-list' : 'source-card' },
    !full &&
      div(
        { className: 'row' },
        h2('หลักฐานประกอบ'),
        span({ className: 'counter' }, catalog.sources.length),
      ),
    catalog.sources.map((source, i) => {
      const details = div(
        { className: 'source-line' },
        span({ className: 'tile t' + i }, icon(symbols[i] ?? Database, 21)),
        div(
          strong(source.label),
          small(numberText(source.count) + ' รายการ' + (i === 2 ? ' ก่อนตัดซ้ำ' : '')),
        ),
        !full && icon(ChevronRight, 16),
      )
      return full
        ? div({ className: 'source-info' }, details, p(source.note), small(source.filename))
        : action('source-action', source.label, () => store.panel('sources'), details)
    }),
    div(
      { className: 'warning' },
      strong(icon(CircleAlert, 16), 'จุดที่ควรตรวจสอบ'),
      p('เวลาสแกนและวันลาอย่างเดียวยืนยันไม่ได้ว่าใครเข้าเวรแทนใคร'),
    ),
    full &&
      div(
        { className: 'quality' },
        strong('การตรวจข้อมูลทั้งสองเดือน'),
        catalog.issues.map((issue) => p('• ' + issue)),
        p(
          'จับคู่สแกนเข้าในช่วง ±1 ชั่วโมงจากต้นกะ และออกในช่วง ±3 ชั่วโมงจากท้ายกะ โดยใช้เวลาท้องถิ่นในไฟล์',
        ),
      ),
  )
}

export function panel(store: Store) {
  const { panel } = store.state.value
  if (!panel) return null
  const close = () => store.panel()
  const details = typeof panel === 'object'
  const title = details
    ? 'รายละเอียด ' + panel.rows.length + ' รายการ'
    : {
        sources: 'แหล่งข้อมูล',
        saved: 'บันทึกไว้',
        period: 'เลือกเดือนที่ต้องการถาม',
        analysis: 'บทวิเคราะห์จาก Qwen Code',
      }[panel]
  return div(
    {
      className: 'overlay',
      onClick: (e: MouseEvent) => {
        if (e.target === e.currentTarget) close()
      },
    },
    div(
      {
        className: 'sheet' + (details ? ' wide' : ''),
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': title,
      },
      div({ className: 'row' }, h2(title), action('square close', 'ปิด', close, icon(X, 21))),
      details
        ? div(
            grid(panel),
            panel.columns.includes('ออก') && small('+1 หมายถึงเวลาออกของวันถัดไป เวรนับตามวันที่เริ่ม'),
          )
        : toolContent(store, panel),
    ),
  )
}

export type Tool = 'sources' | 'saved' | 'period' | 'analysis'

// Body of a data tool, shown either in the modal sheet or in a side-panel tab.
export function toolContent(store: Store, tool: Tool) {
  const { current, catalog } = store.state.value
  return tool === 'analysis'
    ? analysis(store, true)
    : tool === 'sources'
      ? sources(store, true)
      : tool === 'saved'
        ? chatList(store, true)
        : catalog.months.map((month) =>
            action(
              'history-item' + (month === current.context.month ? ' selected' : ''),
              monthLabel(month, true),
              () =>
                void store.send('สรุป OT ' + monthLabel(month, true), {
                  ...current.context,
                  day: undefined,
                  month,
                }),
              monthLabel(month, true),
              icon(ChevronRight, 17),
            ),
          )
}
