import type { Figure } from './diagram-layout.ts'
import { captions, heading, stack, units, wrap } from './diagram-layout.ts'
import { label, svg } from './svg.ts'

function panels(figure: Figure) {
  if (figure.steps.length > 3)
    return
  const width = 852 / figure.steps.length
  const lines = captions(figure, width - 52, 36)
  if (!lines)
    return
  const h = lines.some(s => s.length === 2)
    ? 452
    : 406
  const colors = ['#ffcf64', '#a7e9d4', '#c9c3ff']
  const marks = [
    '<circle r="28" fill="#fb5c30" cx="-12"/><circle r="27" fill="none" stroke="#252449" stroke-width="6" cx="12"/>',
    '<rect x="-31" y="-24" width="48" height="48" fill="#435be9" transform="rotate(15)"/><rect x="-12" y="-24" width="48" height="48" stroke="#252449" stroke-width="6" fill="none"/>',
    '<circle r="27" fill="#ff768d" cx="10"/><rect x="-30" y="-13" width="50" height="26" fill="none" stroke="#252449" stroke-width="6" transform="rotate(-30)"/>'
  ]
  const tiles = figure.steps.map((step, i) => `
    <g transform="translate(${24 + width * (i + 0.5)} 124)" text-anchor="middle">
      <rect x="${10 - width / 2}" width="${width - 20}" height="${h - 158}" rx="24" fill="${colors[i]}"/>
      <g transform="translate(0 65)">${marks[i]}</g>
      ${label(0, 149, step.label, 36, '#191932', 900)}
      ${lines[i]!.map((s, j) => label(0, 208 + j * 46, s, 33, '#28283d')).join('')}
    </g>`)
  return svg(900, h, `
    <rect width="900" height="${h}" rx="24" fill="#fff7eb"/>
    ${heading(figure, 42, 82, '#191932')}
    ${tiles.join('')}`)
}

function matrix(figure: Figure) {
  const names = figure.steps.map(s => wrap(s.label, 8))
  const details = figure.steps.map(s => wrap(s.detail, 13))
  if ([
    ...names,
    ...details
  ].some(lines => !lines.length)) {
    return
  }
  let y = 124
  const rows = figure.steps.map((_, i) => {
    const left = names[i]!
    const right = details[i]!
    const h = Math.max(left.length, right.length) === 2
      ? 144
      : 110
    const top = y
    y += h
    return `<g transform="translate(0 ${top})">
      <rect x="34" width="832" height="${h}" fill="${i % 2
        ? '#efeffb'
        : '#ffffff'}"/>
      <line x1="34" y1="0" x2="866" y2="0" stroke="#bfc1df" stroke-width="2"/>
      ${left.map((s, j) => label(60, h / 2 + 13 + (j - (left.length - 1) / 2) * 46, s, 36, '#39309a', 700)).join('')}
      ${right.map((s, j) => label(398, h / 2 + 12 + (j - (right.length - 1) / 2) * 46, s, 33, '#272747')).join('')}
    </g>`
  })
  return svg(900, y + 35, `
    <rect width="900" height="${y + 35}" rx="24" fill="#f7f7ff"/>
    <rect x="34" y="40" width="832" height="84" rx="12" fill="#493da5"/>
    <rect x="34" y="102" width="832" height="22" fill="#493da5"/>
    ${heading(figure, 60, 96, '#ffffff')}
    ${rows.join('')}
    <line x1="372" y1="124" x2="372" y2="${y}" stroke="#bfc1df" stroke-width="2"/>
    <line x1="34" y1="${y}" x2="866" y2="${y}" stroke="#493da5" stroke-width="4"/>`)
}

function index(figure: Figure) {
  const colors = [
    '#a8e8ed',
    '#ffb17f',
    '#c6baff',
    '#f3d787',
    '#ffaccc',
    '#89e0be'
  ]
  let y = 120
  const rows = figure.steps.map(({ label: name, detail }, i) => {
    const lines = wrap(detail, 20, true)
    const top = y
    y += lines.length === 2
      ? 198
      : 152
    return `<g transform="translate(44 ${top})">
      <line x2="812" stroke="#475467" stroke-width="2"/>
      ${label(0, 107, String.fromCharCode(65 + i), 90, colors[i]!, 900)}
      ${label(124, 63, name, Math.min(39, Math.floor(682 / units(name))), '#ffffff', 700)}
      ${lines.map((s, j) => label(124, 115 + j * 46, s, 33, '#cbd6df')).join('')}
    </g>`
  })
  return svg(900, y + 12, `
    <rect width="900" height="${y + 12}" rx="24" fill="#182336"/>
    ${heading(figure, 44, 81, '#f6f7ff')}
    ${rows.join('')}`)
}

export const comparisonTemplates = [
  { name: 'panels', render: panels, reason: '拼色分栏让少量短选项并排展示。' },
  { name: 'matrix', render: matrix, reason: '对照表左列放选项，右列按行对齐说明。' },
  { name: 'index', render: index, reason: '深色索引用字母区分同级选项，长说明可折行。' },
  {
    name: 'comparison',
    render: (f: Figure) => stack(f, false),
    reason: '浅色卡片平行列出选项，不标次序。'
  }
] as const
