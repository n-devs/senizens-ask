import { aside, div, h1, h2, header, input, label, p, small, span, strong } from '@elitjs/el'
import {
  Bookmark,
  BookmarkCheck,
  CalendarDays,
  ChevronRight,
  CircleAlert,
  Database,
  FileCheck2,
  Fingerprint,
  Menu,
  MessageSquareText,
  PanelLeft,
  Pencil,
  Plus,
  X,
} from 'lucide'
import { monthLabel, numberText } from '../../../../packages/contracts/ask.ts'
import { action, brand, grid, icon } from '../../shared/ui.ts'
import { chatTitle, type Store } from './store.ts'
import { analysis, analysisLink } from './analysis.ts'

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

export function navigation(store: Store) {
  const { catalog, drawer, config } = store.state.value
  return aside(
    { className: 'sidebar', 'aria-label': 'เมนูหลัก' },
    div({ className: 'row' }, brand(), drawer && action('square mobile', 'ปิดเมนู', store.toggle, icon(X))),
    action('new-chat', 'เริ่มบทสนทนาใหม่', store.start, icon(Plus, 20), 'เริ่มบทสนทนาใหม่'),
    div(
      { className: 'links' },
      action(
        'nav-link active',
        'บทสนทนา',
        () => {
          if (drawer) store.toggle()
          document.querySelector('textarea')?.focus()
        },
        icon(MessageSquareText),
        'บทสนทนา',
      ),
      config.bookmarks &&
        action('nav-link', 'บันทึกไว้', () => store.panel('saved'), icon(Bookmark), 'บันทึกไว้'),
      action(
        'nav-link',
        'แหล่งข้อมูล',
        () => store.panel('sources'),
        icon(Database),
        'แหล่งข้อมูล',
        span({ className: 'counter' }, catalog.sources.length),
      ),
      analysisLink(store),
    ),
    div({ className: 'history' }, small('ล่าสุด'), chatList(store)),
    div(
      { className: 'profile' },
      span({ className: 'avatar' }, 'NP'),
      div(strong('Nutthapat'), small('ผู้บริหาร · โหมดสาธิต')),
    ),
  )
}

export function topbar(store: Store) {
  const { current, collapsed, pending, config } = store.state.value
  const title = chatTitle(current)
  const bookmarkLabel = current.saved ? 'ยกเลิกบันทึก' : 'บันทึกบทสนทนา'
  return header(
    { className: 'topbar' },
    action('square desktop', collapsed ? 'ขยายเมนู' : 'ย่อเมนู', store.toggle, icon(PanelLeft, 21)),
    action('square mobile', 'เปิดเมนู', store.toggle, icon(Menu, 22)),
    h1(
      !config.editChatTitle ? span({ title }, title) : label(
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
        icon(Pencil, 15),
      ),
    ),
    config.bookmarks && current.turns.length
      ? action(
          'square' + (current.saved ? ' marked' : ''),
          bookmarkLabel,
          store.bookmark,
          icon(current.saved ? BookmarkCheck : Bookmark, 21),
        )
      : null,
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
  const { panel, current, catalog } = store.state.value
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
        : panel === 'analysis'
          ? analysis(store, true)
          : panel === 'sources'
          ? sources(store, true)
          : panel === 'saved'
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
              ),
    ),
  )
}
