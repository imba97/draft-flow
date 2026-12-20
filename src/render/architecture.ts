import type { Figure } from './diagram-layout.ts'
import { captions, heading, stack, units, wrap } from './diagram-layout.ts'
import { label, svg } from './svg.ts'

function blocks(figure: Figure) {
  if (figure.steps.length > 3)
    return
  const width = 864 / figure.steps.length
  const lines = captions(figure, width - 22, 37)
  if (!lines)
    return
  const h = lines.some(d => d.length > 1)
    ? 512
    : 466
  const colors = ['#5b55e9', '#00827e', '#d95a28']
  const nodes = figure.steps.map((step, i) => `
    <g transform="translate(${18 + width * (i + 0.5)} 218)" text-anchor="middle">
      ${i
        ? `<path d="M${96 - width} 0H-99M-118 -17L-98 0L-118 17"
        fill="none" stroke="#493da4" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`
        : ''}
      <g fill="${colors[i]}">
        <path d="M-79 56L0 17L79 56L0 95Z" opacity=".14"/>
        <path d="M-73 -38L0 -75L73 -38V38L0 75L-73 38Z"/>
        <path fill="white" opacity=".28" d="M-73 -38L0 -75L73 -38L0 0Z"/>
        <path fill="#15154c" opacity=".28" d="M73 -38V38L0 75V0Z"/>
        <path d="M-33 -38L0 -55L33 -38L0 -21Z" fill="none" stroke="#fff" stroke-width="5"/>
        <path d="M-54 -6L-20 11M-54 11L-31 23" fill="none" stroke="white" stroke-width="5"/>
      </g>
      ${label(0, 139, step.label, 37, '#232042', 700)}
      ${lines[i]!.map((s, j) => label(0, 197 + j * 46, s, 33, '#494965')).join('')}
    </g>`)
  return svg(900, h, `
    <rect width="900" height="${h}" rx="24" fill="#f3f1ff"/>
    <path d="M48 44V89" stroke="#5b55e9" stroke-width="12"/>
    ${heading(figure, 78, 83, '#232042')}
    ${nodes.join('')}`)
}

function blueprint(figure: Figure) {
  const descriptions = figure.steps.map(s => wrap(s.detail, 13))
  if (figure.steps.some(s => units(s.label) > 7.4) || descriptions.some(d => !d.length))
    return
  let y = 138
  const nodes = figure.steps.map(({ label: name }, i) => {
    const lines = descriptions[i]!
    const height = lines.length === 2
      ? 142
      : 110
    const mid = height / 2
    const top = y
    y += height + 62
    return `<g transform="translate(48 ${top})">
      ${i ? '<path d="M160 -62V-11M146 -26L160 -10L174 -26" fill="none" stroke="#ffc16b" stroke-width="6"/>' : ''}
      <rect width="804" height="${height}" rx="6" fill="#0d304d" stroke="#65d8ed" stroke-width="3"/>
      <path d="M320 0V${height}" stroke="#65d8ed" stroke-width="2" stroke-dasharray="8 6"/>
      <g text-anchor="middle">${label(160, mid + 13, name, 38, '#90f7ef', 700)}</g>
      ${lines.map((s, j) => label(348, mid + 12 + (j - (lines.length - 1) / 2) * 46, s, 33, '#f3f9ff')).join('')}
    </g>`
  })
  const h = y - 16
  return svg(900, h, `
    <defs><pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
      <path d="M0 32V0H32" stroke="#284766" stroke-width="2" fill="none"/></pattern></defs>
    <rect width="900" height="${h}" rx="24" fill="#0b223b"/>
    <rect width="900" height="${h}" rx="24" fill="url(#grid)"/>
    <path d="M48 82V47H83M62 96V61H97" stroke="#ffc16b" stroke-width="6" fill="none"/>
    ${heading(figure, 124, 86, '#ffffff')}
    ${nodes.join('')}`)
}

function layers(figure: Figure) {
  const colors = ['#ffd699', '#a8e3da', '#c4d1ff']
  let y = 134
  const nodes = figure.steps.map(({ label: name, detail }, i) => {
    const lines = wrap(detail, 21, true)
    const h = lines.length === 1
      ? 142
      : 188
    const top = y
    y += h + 83
    return `<g transform="translate(450 ${top})" text-anchor="middle">
      ${i ? '<path d="M0 -51V-14M-13 -28L0 -14L13 -28" fill="none" stroke="#382e32" stroke-width="6"/>' : ''}
      <g stroke="#382e32" stroke-width="4" stroke-linejoin="round">
        <path d="M-401 ${h}v17H401v-17" fill="#fff"/>
        <path d="M-361 0H361L401 ${h}H-401Z" fill="${colors[i % colors.length]}"/>
      </g>
      ${label(0, 58, name, 39, '#2c2530', 800)}
      ${lines.map((s, j) => label(0, 113 + j * 46, s, 33, '#343041')).join('')}
    </g>`
  })
  const h = y - 22
  return svg(900, h, `
    <rect width="900" height="${h}" rx="24" fill="#fffaed"/>
    <g text-anchor="middle">${label(450, 83, figure.title, Math.min(45, Math.floor(804 / figure.title.length)), '#302836', 900)}</g>
    ${nodes.join('')}`)
}

export const architectureTemplates = [
  { name: 'blocks', render: blocks, reason: '立体模块从左到右展示短链路，箭头指向下一个模块。' },
  { name: 'blueprint', render: blueprint, reason: '深蓝网格左列连接模块，右列对齐职责说明。' },
  { name: 'layers', render: layers, reason: '彩色分层从上到下连接模块，长说明可折行。' },
  {
    name: 'ordered-steps',
    render: (f: Figure) => stack(f, true),
    reason: '竖排卡片保留单向依赖和完整说明。'
  }
] as const
