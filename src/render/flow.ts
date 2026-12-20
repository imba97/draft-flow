import type { Figure } from './diagram-layout.ts'
import { captions, stack, units, wrap } from './diagram-layout.ts'
import { label, svg } from './svg.ts'

function sketch(figure: Figure) {
  if (figure.steps.length > 3)
    return
  const width = 864 / figure.steps.length
  const ink = '#191c2f'
  const marks = [
    '<circle r="49" fill="#ff783c"/>',
    '<rect x="-44" y="-44" width="88" height="88" rx="14" transform="rotate(8)" fill="#92c4ff"/>',
    '<path d="M0 -55L21 -44L43 -40L48 -17L56 0L44 21L40 42L17 47L0 56L-21 44L-42 40L-47 17L-56 0L-44 -21L-40 -42L-17 -47Z" fill="#a8e8ac"/>'
  ]
  const descriptions = captions(figure, width - 22, 36)
  if (!descriptions)
    return
  const nodes = figure.steps.map((step, i) => {
    const arrow = i === 0
      ? ''
      : `<path d="M${74 - width} 3 Q${-width / 2} -22 -77 -3 M-94 -21 L-75 -3 L-100 6"
      stroke="${ink}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
    return `<g transform="translate(${18 + width * (i + 0.5)} 202)" text-anchor="middle">
      ${arrow}
      <g stroke="${ink}" stroke-width="5" stroke-linejoin="round">
        <g transform="translate(4 6)" stroke-width="8">${marks[i]}</g>${marks[i]}
      </g>
      ${label(0, 18, String(i + 1), 50, ink, 900)}
      ${label(0, 130, step.label, 36, ink, 700)}
      ${descriptions[i]!.map((line, row) => label(0, 187 + row * 46, line, 33, '#384252')).join('')}
    </g>`
  })
  const h = descriptions.some(d => d.length > 1)
    ? 488
    : 442
  return svg(900, h, `
    <rect width="900" height="${h}" fill="#fff7e4" rx="24"/>
    <path d="M44 94 Q170 78 302 89 L294 108 Q164 99 45 111Z" fill="#ffca40"/>
    ${label(44, 83, figure.title, Math.min(46, Math.floor(810 / figure.title.length)), ink, 900)}
    ${nodes.join('')}`)
}

function terminal(figure: Figure) {
  let h = 140
  let spacing = 166
  const nodes = figure.steps.map(({ label: name, detail }, i) => {
    const y = h + 58
    const start = 42 - spacing
    const lines = wrap(detail, 21, true)
    spacing = lines.length === 2
      ? 210
      : 166
    h += spacing
    return `<g transform="translate(86 ${y})">
      ${i
        ? `<path d="M0 ${start}V-50 M-10 -61L0 -49L10 -61" fill="none" stroke="#6be7cc" stroke-width="4"/>`
        : ''}
      <circle r="35" fill="#173539" stroke="#6be7cc" stroke-width="3"/>
      <g text-anchor="middle">${label(0, 11, String(i + 1).padStart(2, '0'), 32, '#92ffdf', 700)}</g>
      ${label(75, -2, name, 39, '#f3f8ff', 700)}
      ${lines.map((line, n) => label(75, 55 + n * 44, line, 33, '#c2cfde')).join('')}
    </g>`
  })
  return svg(900, h, `
    <rect width="900" height="${h}" rx="24" fill="#101c2d"/>
    <path d="M0 108H900" stroke="#34455e" stroke-width="3"/>
    <circle cx="46" cy="54" r="10" fill="#fa8c71"/><circle cx="78" cy="54" r="10" fill="#ffd16e"/><circle cx="110" cy="54" r="10" fill="#a4f894"/>
    ${label(154, 69, figure.title, Math.min(42, Math.floor(708 / figure.title.length)), '#b9ff83', 700)}
    ${nodes.join('')}`)
}

function route(figure: Figure) {
  if (figure.steps.some(s => units(s.detail) > 19))
    return
  const h = 190 + figure.steps.length * 206
  const nodes = figure.steps.map(({ label: name, detail }, i) => {
    const right = i % 2 === 1
    const direction = right
      ? -1
      : 1
    const x = right ? 790 : 110
    const y = 218 + i * 206
    const tx = direction * 88
    return `<g transform="translate(${x} ${y})">
      ${i
        ? `<path transform="scale(${direction} 1)" d="M680 -148 Q680 -103 632 -103 H48 Q0 -103 0 -60 M-14 -75 L0 -59 L14 -75"
        fill="none" stroke="#315bde" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`
        : ''}
      <circle r="48" fill="#254dd5"/>
      <g text-anchor="middle">${label(0, 15, String(i + 1), 44, '#fff', 900)}</g>
      <g text-anchor="${right ? 'end' : 'start'}">
        ${label(tx, -6, name, Math.min(41, Math.floor(620 / name.length)), '#112d70', 700)}
        ${label(tx, 53, detail, 32, '#324469')}
      </g></g>`
  })
  return svg(900, h, `
    <defs><pattern id="grid" width="36" height="36" patternUnits="userSpaceOnUse">
      <path d="M36 0H0V36" fill="none" stroke="#dbe5fb" stroke-width="2"/></pattern></defs>
    <rect width="900" height="${h}" rx="24" fill="#f5f8ff"/>
    <rect width="900" height="${h}" rx="24" fill="url(#grid)"/>
    <path d="M49 55H95 M49 73H82 M49 91H69" stroke="#fc632c" stroke-width="9"/>
    ${label(122, 88, figure.title, Math.min(45, Math.floor(730 / figure.title.length)), '#112d70', 900)}
    ${nodes.join('')}`)
}

export const flowTemplates = [
  { name: 'terminal', render: terminal, reason: '深色终端，用编号和箭头从上到下串联步骤。' },
  {
    name: 'ordered-steps',
    render: (f: Figure) => stack(f, true),
    reason: '竖排卡片，为每项说明保留整行。'
  },
  { name: 'sketch', render: sketch, reason: '横向手绘，短流程的步骤和说明可并排阅读。' },
  { name: 'route', render: route, reason: '蓝色折线，沿箭头交替阅读左右两侧的步骤。' }
] as const
