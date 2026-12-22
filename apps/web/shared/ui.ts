import { createElementFactory, div, span, button, img, table, thead, tr, th, td, tbody } from '@elitjs/el'
import type { Child } from '@elitjs/core'
import type { Grid } from '../../../packages/contracts/ask.ts'
import type { IconNode } from 'lucide'

// Elit treats short props starting with "c" (cx, cy) as className, so circles
// are drawn as equivalent arc paths instead.
export function circlePath(cx: number, cy: number, r: number) {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
}

export function icon(paths: IconNode, size = 19) {
  const svg = createElementFactory('svg')
  return svg(
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.8,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    paths.map(([name, attrs]) => name === 'circle'
      ? createElementFactory('path')({ d: circlePath(Number(attrs.cx), Number(attrs.cy), Number(attrs.r)) })
      : createElementFactory(name)(attrs)),
  )
}

export const action = (className: string, label: string, fn: () => void, ...children: Child[]) =>
  button({ className, type: 'button', 'aria-label': label, title: label, onClick: fn }, ...children)

export const brand = () =>
  div(
    { className: 'brand' },
    img({ src: '/logo.svg', alt: '', width: 34, height: 34 }),
    span('The Senizens'),
  )

export function grid(data: Grid) {
  return div(
    { className: 'grid-wrap', tabindex: 0 },
    table(
      thead(tr(data.columns.map((name) => th({ scope: 'col' }, name)))),
      tbody(data.rows.map((row) => tr(row.map((value) => td(value))))),
    ),
  )
}
