import { div, h3, p, small, span, strong } from '@elitjs/el'
import { ChartNoAxesColumn, Lightbulb, ListChecks } from 'lucide'
import { numberText, type ExecutiveCard } from '../../../../packages/contracts/ask.ts'
import { action, grid, icon } from '../../shared/ui.ts'
import type { Store } from './store.ts'

function cardView(card: ExecutiveCard, store: Store) {
  if (card.kind === 'kpi') return div(
    { className: 'executive-card metric-card' },
    h3(card.title),
    div({ className: 'metric-number' }, strong(numberText(card.value)), span(card.unit)),
    card.detail && small(card.detail),
  )
  if (card.kind === 'bar') {
    const max = Math.max(1, ...card.items.map((item) => item.value))
    return div(
      { className: 'executive-card wide-card' },
      h3(icon(ChartNoAxesColumn, 17), card.title),
      div({ className: 'executive-bars' }, card.items.map((item) => div(
        { className: 'executive-bar-row' },
        div({ className: 'executive-bar-label' }, span(item.label), strong(numberText(item.value) + ' ' + card.unit)),
        div({ className: 'track', 'aria-hidden': 'true' }, div({ className: 'bar', style: { width: Math.max(0, Math.min(100, item.value / max * 100)) + '%' } })),
      ))),
    )
  }
  if (card.kind === 'table') return div(
    { className: 'executive-card wide-card' },
    h3(card.title),
    grid({ ...card.data, rows: card.data.rows.slice(0, 6) }),
    card.data.rows.length > 6 && action('expand', 'ดูตารางฉบับเต็ม', () => store.panel(card.data), 'ดูทั้งหมด ' + card.data.rows.length + ' รายการ'),
  )
  return div(
    { className: 'executive-card wide-card ' + (card.kind === 'action' ? 'action-card' : 'insight-card') },
    h3(icon(card.kind === 'action' ? ListChecks : Lightbulb, 18), card.title),
    p({ className: 'ai-text' }, card.text),
  )
}

export function executiveCards(cards: ExecutiveCard[], store: Store) {
  return cards.length ? div({ className: 'executive-cards' }, cards.map((card) => cardView(card, store))) : null
}
