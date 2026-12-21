import { article, button, div, h2, h3, p, small, span, strong } from '@elitjs/el'
import { ArrowUpRight, ChevronDown, ListFilter, Sparkles } from 'lucide'
import { numberText, prompts } from '../../../../packages/contracts/ask.ts'
import type { Answer } from '../../../../packages/contracts/ask.ts'
import { action, grid, icon } from '../../shared/ui.ts'
import type { Store, Turn } from './store.ts'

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
  const rows = evidence?.rows.length
  const { catalog } = store.state.value
  return article(
    { className: 'turn' },
    question(text),
    div(
      { className: 'byline' },
      span({ className: 'assistant-icon' }, icon(Sparkles, 19)),
      strong(assistant?.chat === 'qwen' ? 'ผู้ช่วย OT · Qwen' : 'ผู้ช่วย OT'),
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
    p({ className: answer.conversational ? 'ai-text' : '' }, answer.summary),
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
      strong('คำอธิบายจาก Qwen'),
      p({ className: 'ai-text' }, assistant.reply),
    ),
    assistant && small(
      { className: 'memory-status' },
      [
        assistant.chat === 'unavailable' && 'เชื่อมต่อ Qwen ไม่ได้ ใช้ผลในเครื่อง',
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

export function welcome(store: Store) {
  const { overview, compare, people, method } = prompts
  const { config } = store.state.value
  return div(
    { className: 'welcome' },
    span({ className: 'assistant-icon' }, icon(Sparkles, 30)),
    h2(config.welcomeTitle),
    p(config.suggestions ? 'เลือกคำถามด้านล่าง หรือพิมพ์ถามเป็นภาษาไทยได้เลย' : 'พิมพ์ถามเป็นภาษาไทยได้เลย'),
    chips(store, [overview, compare, people, method]),
  )
}
