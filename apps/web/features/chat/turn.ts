import { article, button, createElementFactory, div, h2, h3, p, small, span, strong } from '@elitjs/el'
import type { Child } from '@elitjs/core'
import { ArrowUpRight, BookOpen, Calculator, CalendarSearch, ChartColumn, ChevronDown, ListFilter, Puzzle, Sparkles, UsersRound } from 'lucide'
import { numberText, prompts } from '../../../../packages/contracts/ask.ts'
import type { Answer } from '../../../../packages/contracts/ask.ts'
import { action, circlePath, grid, icon } from '../../shared/ui.ts'
import type { Store, Turn } from './store.ts'
import { executiveCards } from './cards.ts'
import { isAdministrator } from '../../../../packages/contracts/auth.ts'
import { pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { accountDraftCard } from '../auth/account-tools.ts'
import { skillDraftCard } from '../skills/draft.ts'
import { agentDraftCard } from '../agents/draft.ts'
import { instructionDraftCard } from '../instructions/draft.ts'
import { rosterDraftCard } from '../roster/draft.ts'
import { leaveDraftCard } from '../leave/draft.ts'

function chart(answer: Answer) {
  const data = answer.chart!
  const max = Math.max(1, ...data.map((r) => r.hours))
  return div(
    { className: 'chart' },
    div(
      { className: 'row' },
      strong('ชั่วโมง OT · ' + (answer.context.employee ?? answer.context.department ?? 'ทุกแผนก')),
      answer.change && span({ className: 'badge' }, answer.change),
    ),
    data.map((r) =>
      div(
        { className: 'bar-row' },
        span(r.label),
        div(
          { className: 'track' },
          div({ className: 'bar', style: { width: (r.hours / max) * 100 + '%' } }),
        ),
        strong(numberText(r.hours) + ' ชม.'),
      ),
    ),
  )
}

export const question = (text: string) => div({ className: 'question' }, text)
export function chips(store: Store, questions: string[]) {
  if (!store.state.value.config.suggestions || !questions.length) return null
  return div(
    { className: 'chips' },
    questions.map((text) =>
      action('chip', text, () => void store.send(text), text, icon(ArrowUpRight, 15)),
    ),
  )
}

export function turn(store: Store, { question: text, answer }: Turn, last: boolean) {
  const { table, evidence, context, assistant } = answer
  const provider = assistant?.chat === 'zai' ? 'Z.ai' : assistant?.chat === 'openai' ? 'OpenAI'
    : assistant?.chat === 'qwen' ? 'Qwen' : undefined
  const rows = evidence?.rows.length
  const { catalog, user } = store.state.value
  const agentName = user?.agent.name ?? 'ผู้ช่วย OT'
  return article(
    { className: 'turn' },
    question(text),
    div(
      { className: 'byline' },
      span({ className: 'assistant-icon' }, icon(Sparkles, 19)),
      strong(provider ? agentName + ' · ' + provider + (assistant?.model ? ' · ' + assistant.model : '') : agentName),
      !answer.conversational && action(
        'cite',
        'แสดงแหล่งข้อมูล',
        () => store.panel('sources'),
        'อ้างอิง ' + catalog.sources.length + ' ไฟล์',
        icon(ChevronDown, 14),
      ),
    ),
    h2(answer.title),
    answer.chart && chart(answer),
    answer.chart && h3('เกิดอะไรขึ้น'),
    p({ className: answer.conversational || answer.cards ? 'ai-text' : '' }, answer.summary),
    answer.cards && executiveCards(answer.cards, store),
    !!answer.knowledge?.length && div(
      { className: 'kb-refs' },
      small('อ้างอิงจากคลังความรู้'),
      answer.knowledge.map((ref) => span({ className: 'kb-ref', title: ref.filename }, icon(BookOpen, 13), ref.title)),
    ),
    user && isAdministrator(user.role) && answer.accountDraft && accountDraftCard(user, answer.accountDraft),
    user && isAdministrator(user.role) && answer.skillDraft && skillDraftCard(user, answer.skillDraft),
    user?.role === 'superadmin' && answer.agentDraft && agentDraftCard(user, answer.agentDraft),
    user?.role === 'superadmin' && answer.instructionDraft && instructionDraftCard(user, answer.instructionDraft),
    user?.role === 'manager' && answer.rosterDraft && rosterDraftCard(user, answer.rosterDraft),
    user?.role === 'employee' && answer.leaveDraft && leaveDraftCard(user, answer.leaveDraft),
    table && grid({ ...table, rows: table.rows.slice(0, 5) }),
    table &&
      table.rows.length > 5 &&
      action(
        'expand',
        'ดูตารางฉบับเต็ม',
        () => store.panel(table),
        'ดูทั้งหมด ' + table.rows.length + ' รายการ',
      ),
    answer.advice && div({ className: 'advice' }, h3('คำแนะนำ'), p(answer.advice)),
    assistant?.reply && div(
      { className: 'ai-note' },
      strong('คำอธิบายจาก ' + (provider ?? 'AI')),
      p({ className: 'ai-text' }, assistant.reply),
    ),
    assistant && small(
      { className: 'memory-status' },
      [
        assistant.chat === 'unavailable' && 'เชื่อมต่อ AI ไม่ได้ ใช้ผลในเครื่อง',
        assistant.recalled > 0 && 'พบความจำ ' + assistant.recalled + ' รายการ',
        assistant.memory === 'saved' && 'บันทึกในความจำแล้ว',
        assistant.memory === 'unavailable' && 'ChromaDB ไม่พร้อมใช้งาน',
      ].filter(Boolean).join(' · '),
    ),
    div(
      { className: 'tools' },
      rows && evidence
        ? action(
            'pill',
            'ดูหลักฐาน ' + rows + ' เวร',
            () => store.panel(evidence),
            icon(ListFilter, 17),
            'ดูหลักฐาน ' + rows + ' เวร',
          )
        : null,
      answer.chart &&
        button(
          { className: 'method', type: 'button', onClick: () => void store.send(prompts.method, context) },
          'วิธีคิด OT',
        ),
    ),
    last && chips(store, answer.suggestions),
  )
}

const starterIcons = [ChartColumn, UsersRound, CalendarSearch, Calculator]

function greeting() {
  const hour = new Date().getHours()
  return hour < 12 ? 'อรุณสวัสดิ์ พร้อมเริ่มวันใหม่แล้ว' : hour < 17 ? 'สวัสดีตอนบ่าย งานวันนี้เป็นอย่างไรบ้าง' : 'สวัสดีตอนเย็น วันนี้ทำงานได้ดีมาก'
}

// Decorative line art for the empty state: a tilted timesheet and a clock face.
function homeArt() {
  const svg = createElementFactory('svg')
  const path = createElementFactory('path')
  const line = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }
  return svg(
    { className: 'home-art', viewBox: '0 0 380 210', width: 380, height: 210, 'aria-hidden': 'true' },
    path({ ...line, d: 'M110 22 L338 22 L290 182 L62 182 Z' }),
    path({ ...line, d: 'M98 62 L326 62 M86 102 L314 102 M74 142 L302 142 M186 22 L138 182 M262 22 L214 182' }),
    path({ ...line, fill: '#fff', d: circlePath(318, 160, 40) }),
    path({ ...line, d: 'M318 134 L318 160 L336 172' }),
  )
}

export function starterQuestions(store: Store) {
  const { overview, compare, people, method } = prompts
  const { user, activePlugins } = store.state.value
  const accountActive = !activePlugins || activePlugins.includes('account-manager')
  const attendanceActive = !activePlugins || !isAdministrator(user?.role)
  return isAdministrator(user?.role) ? [
    ...(accountActive ? ['สรุปจำนวนบัญชีตามตำแหน่ง', 'ค้นหาบัญชีที่ปิดใช้งาน', 'ช่วยเตรียมสร้างบัญชีใหม่'] : []),
    ...(attendanceActive ? [overview, compare] : []),
    ...(activePlugins?.includes('system-settings') ? ['ตรวจสอบ Feature Config'] : []),
  ]
    : !attendanceActive ? []
    : user?.role === 'employee' ? ['สรุป OT ของฉัน', 'วันไหนมี OT มากที่สุด?', 'สรุปวันลาของฉัน', method]
    : user?.role === 'manager' ? ['สรุป OT', people, 'วันไหนมี OT มากที่สุด?', method] : [overview, compare, people, method]
}

export function home(store: Store, input: Child) {
  const { config, user, activePlugins } = store.state.value
  const questions = config.suggestions ? starterQuestions(store) : []
  return div(
    { className: 'home' },
    homeArt(),
    h2(greeting()),
    p(user ? [user.agent.name, user.agent.template, user.agent.scope].filter(Boolean).join(' · ') : config.welcomeTitle),
    input,
    activePlugins?.length === 0 && div({ className: 'starters' },
      action('starter', 'เลือก Plugins', () => { location.href = pluginsHref }, icon(Puzzle, 16), 'เลือก Plugins')),
    !!questions.length && div(
      { className: 'starters' },
      questions.map((text, i) =>
        action('starter', text, () => void store.send(text), icon(starterIcons[i % starterIcons.length], 16), text)),
    ),
  )
}
