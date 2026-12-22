import type { Answer, CardSource } from '../../../../packages/contracts/ask.ts'
import type { metrics } from './analyze.ts'

// These values come from the same calculation as the evidence, never the model.
export type CalculatedAnswer = Answer & { cardSources?: CardSource[] }

export function localAnswer({ cardSources: _sources, ...result }: CalculatedAnswer): Answer {
  return result
}

export const kpi = (id: string, title: string, value: number, unit = 'ชม.', detail?: string): CardSource =>
  ({ id, card: { kind: 'kpi', title, value, unit, detail } })

export const bars = (id: string, title: string, items: { label: string; value: number }[]): CardSource =>
  ({ id, card: { kind: 'bar', title, items: items.slice(0, 12), unit: 'ชม.' } })

export function otCards(data: ReturnType<typeof metrics>): CardSource[] {
  const scope = data.subject + ' · ' + data.when
  return [
    kpi('total-ot', 'OT รวม', data.hours, 'ชม.', scope),
    ...(data.previous ? [kpi('ot-change', 'เปลี่ยนจากเดือนก่อน', data.delta, 'ชม.', scope)] : []),
    bars('monthly-ot', 'OT ตามเดือน · ' + data.subject, data.chart.map(({ label, hours }) => ({ label, value: hours }))),
  ]
}

export function availableCards(result: CalculatedAnswer | null): CardSource[] {
  if (!result) return []
  return [
    ...(result.cardSources ?? []),
    ...(result.table?.rows.length ? [{ id: 'result-table', card: { kind: 'table' as const, title: 'รายละเอียดจากข้อมูล', data: result.table } }] : []),
  ]
}

// The model may select a table without receiving its underlying person-level rows.
export function describeCards(sources: CardSource[]) {
  return sources.map(({ id, card }) => card.kind === 'table'
    ? { id, kind: card.kind, title: card.title, columns: card.data.columns, rowCount: card.data.rows.length,
      ...(['แผนก', 'วันที่'].includes(card.data.columns[0]) ? { rows: card.data.rows.slice(0, 12) } : {}) }
    : { id, ...card })
}
