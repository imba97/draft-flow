import type { Figure } from './diagram-layout.ts'
import { validBranch } from '../editor/article.ts'
import { heading, units, wrap } from './diagram-layout.ts'
import { label, svg } from './svg.ts'

function branch(figure: Figure) {
  if (!validBranch(figure))
    throw new Error('分支图输入和输出数量不正确')
  const n = figure.inputs!
  const rows = [
    figure.steps.slice(0, n),
    [figure.steps[n]!],
    figure.steps.slice(n + 1)
  ]
  const fills = ['#ffffff', '#10374b', '#ccf5e6']
  const nodes: string[] = []
  const links: string[] = []
  let y = 128
  for (const [row, steps] of rows.entries()) {
    const width = Math.min(710, Math.floor(852 / steps.length) - 16)
    const dark = row === 1
    const lines = (value: string, size: number) => {
      const limit = Math.floor((width - 32) / size)
      const parts = units(value) > limit * 2
        ? wrap(value, limit * 2, true)
        : [value]
      return parts.flatMap(p => wrap(p, limit, true))
    }
    const cards = steps.map(step => ({
      names: lines(step.label, 32),
      details: lines(step.detail, 28)
    }))
    const height = Math.max(142, ...cards.map(c => c.names.length * 38 + c.details.length * 34 + 68))
    const line = (x: number, start: number, end: number) =>
      `<path d="M${x} ${start}V${end}m-10 -12 10 12 10 -12" fill="none" stroke="#12826d" stroke-width="5" stroke-linejoin="round"/>`
    const centers = steps.map((_, i) => 24 + 852 * (i + 0.5) / steps.length)
    if (!dark) {
      const split = row === 0
        ? y + height + 36
        : y - 46
      const from = centers[0]!
      const to = centers.at(-1)!
      links.push(`<path d="M${from} ${split}H${to}" stroke="#12826d" stroke-width="5"/>`)
      if (row === 0) {
        for (const x of centers)
          links.push(`<path d="M${x} ${y + height}V${split}" stroke="#12826d" stroke-width="5"/>`)
        links.push(line(450, split, split + 37))
      }
      else {
        links.push(`<path d="M450 ${y - 82}V${split}" stroke="#12826d" stroke-width="5"/>`)
        for (const x of centers)
          links.push(line(x, split, y - 9))
      }
    }
    cards.forEach(({ names, details }, i) => {
      const x = centers[i]!
      const top = y + (height - names.length * 38 - details.length * 34 - 10) / 2
      nodes.push(`<rect x="${x - width / 2}" y="${y}" width="${width}" height="${height}" rx="22" fill="${fills[row]}"/><g text-anchor="middle">
        ${names.map((v, j) => label(x, top + 31 + j * 38, v, 32, dark ? '#b6f7cf' : '#12344b', 700)).join('')}
        ${details.map((v, j) => label(x, top + names.length * 38 + 39 + j * 34, v, 28, dark ? '#fff' : '#2b485e')).join('')}
      </g>`)
    })
    y += height + 82
  }
  return svg(900, y - 44, `<rect width="900" height="${y - 44}" rx="24" fill="#edf3f8"/>${heading(figure, 44, 78, '#10374b')}${links.join('')}${nodes.join('')}`)
}

export const branchTemplates = [
  { name: 'junction', render: branch, reason: '多项输入汇入处理节点，分别展示输出。' }
] as const
