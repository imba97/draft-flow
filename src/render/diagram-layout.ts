import type { Article } from '../editor/article.ts'
import { label, svg } from './svg.ts'

export type Figure = NonNullable<Article['figure']>

export function stack(figure: Figure, arrow: boolean) {
  let height = 150
  const nodes = figure.steps.map(({ label: name, detail }, index) => {
    const y = height - 20
    const lines = wrap(detail, 24, true)
    const card = lines.length === 2
      ? 192
      : 148
    height += card + 44
    const connector = arrow && index > 0
      ? `<path d="M91 ${y - 44}v29m-10 -9 10 10 10 -10" stroke="#196d66" stroke-width="5" fill="none"/>`
      : ''
    return `${connector}
      <rect x="30" y="${y}" width="840" height="${card}" rx="18" fill="white"/>
      ${arrow
        ? `<circle cx="91" cy="${y + 49}" r="25" fill="#173955"/>${label(82, y + 59, String(index + 1), 28, '#ffffff', 700)}`
        : `<circle cx="91" cy="${y + 49}" r="13" fill="#198675"/>`}
      ${label(138, y + 62, name, 38, '#142d43', 700)}
      ${lines.map((line, n) => label(66, y + 117 + n * 44, line, 32, '#3c5c65')).join('')}`
  })
  return svg(900, height, `
    <rect width="900" height="${height}" rx="24" fill="#eaf4f1"/>
    <rect x="44" y="44" width="9" height="47" fill="#198675"/>
    ${label(76, 82, figure.title, Math.min(40, Math.floor(775 / figure.title.length)), '#136056', 700)}
    ${nodes.join('')}`)
}

// 按全角字符估算上限，窄拉丁字母与空格留出字距，宽字符按全角处理。
export function units(value: string) {
  return Array.from(value).reduce((n, c) => n + (/\s/.test(c)
    ? 0.35
    : /[a-z0-9]/i.test(c) && !/[MW]/i.test(c)
      ? 0.8
      : 1), 0)
}

const words = new Intl.Segmenter('zh-CN', { granularity: 'word' })

// 说明最多两行，优先在词边界处平衡两行宽度。
export function wrap(detail: string, limit: number, breakWord = false) {
  if (units(detail) <= limit)
    return [detail]
  let best: string[] = []
  let delta = Infinity
  for (const { index } of words.segment(detail)) {
    const a = detail.slice(0, index).trim()
    const b = detail.slice(index).trim()
    const left = units(a)
    const right = units(b)
    if (Math.max(left, right) > limit || /^[，。！？、：；）]/.test(b) || /[（「《]$/.test(a))
      continue
    if (Math.abs(left - right) < delta) {
      best = [a, b]
      delta = Math.abs(left - right)
    }
  }
  // 竖排也可能遇到整串标识符，必要时按字符折行，不丢字。
  if (!best.length && breakWord) {
    const chars = Array.from(detail)
    const mid = Math.ceil(chars.length / 2)
    return [
      chars.slice(0, mid).join(''),
      chars.slice(mid).join('')
    ]
  }
  return best
}

// 窄栏中标题不折行，说明最多两行，放不下时交给其他模板。
export function captions(figure: Figure, width: number, size: number) {
  if (figure.steps.some(s => units(s.label) * size > width))
    return
  const lines = figure.steps.map(s => wrap(s.detail, width / 33))
  if (lines.every(d => d.length))
    return lines
}

export function heading(figure: Figure, x: number, y: number, color: string) {
  const size = Math.min(44, Math.floor((852 - x) / figure.title.length))
  return label(x, y, figure.title, size, color, 800)
}
