import type { Article } from '../editor/article.ts'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'

type Figure = NonNullable<Article['figure']>
const family = process.platform === 'win32'
  ? 'Microsoft YaHei'
  : process.platform === 'darwin'
    ? 'PingFang SC'
    : 'Noto Sans CJK SC'

export function escapeText(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\'', '&#39;')
}

function label(x: number, y: number, text: string, size: number, color: string, weight = 400) {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}">${escapeText(text)}</text>`
}

function svg(width: number, height: number, body: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="${family}">${body}</svg>`
}

export function coverSvg(lines: Article['cover']) {
  const titleSize = Math.min(78, Math.floor(680 / Math.max(...lines.map(l => [...l].length))))
  const bars = [
    100,
    170,
    132,
    220,
    256,
    202,
    170,
    235,
    75
  ].map((width, i) => {
    const active = i === 4
    const color = active ? '#c8ff70' : '#536577'
    return `<circle cx="820" cy="${140 + i * 30}" r="5" fill="${color}"/>
      <rect x="840" y="${135 + i * 30}" width="${width}" height="10" rx="5" fill="${color}"/>`
  })
  return svg(1200, 510, `
    <defs><pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="1.4" fill="#475465"/></pattern></defs>
    <rect width="1200" height="510" fill="#101e30"/>
    <rect x="700" width="500" height="510" fill="url(#dots)"/>
    ${label(68, 88, 'IMBA97    /    DEV NOTES', 25, '#c8ff70', 700)}
    ${label(64, 229, lines[0], titleSize, '#fbfaf6', 700)}
    ${label(64, 333, lines[1], titleSize, '#c8ff70', 700)}
    ${label(68, 445, '记录开发，也记录折腾。', 26, '#b8c6d5')}
    <g transform="rotate(-7 968 255)">
      <rect x="778" y="65" width="370" height="371" rx="20" fill="#1a3045" stroke="#647789" stroke-width="2"/>
      <path d="M780 114H1147" stroke="#526777" stroke-width="2"/>
      <circle cx="811" cy="90" r="6" fill="#fe896b"/><circle cx="832" cy="90" r="6" fill="#f8ca6a"/>
      <circle cx="853" cy="90" r="6" fill="#c8ff70"/>
      ${bars}
    </g>`)
}

function stack(figure: Figure, arrow: boolean) {
  const height = 150 + figure.steps.length * 192
  const nodes = figure.steps.map(({ label: name, detail }, index) => {
    const y = 130 + index * 192
    const connector = arrow && index > 0
      ? `<path d="M91 ${y - 44}v29m-10 -9 10 10 10 -10" stroke="#196d66" stroke-width="5" fill="none"/>`
      : ''
    const detailSize = Math.min(30, Math.floor(774 / [...detail].length))
    return `${connector}
      <rect x="30" y="${y}" width="840" height="148" rx="18" fill="white"/>
      <circle cx="91" cy="${y + 49}" r="25" fill="#173955"/>
      ${label(82, y + 59, String(index + 1), 28, '#ffffff', 700)}
      ${label(138, y + 62, name, 38, '#142d43', 700)}
      ${label(66, y + 117, detail, detailSize, '#3c5c65')}`
  })
  return svg(900, height, `
    <rect width="900" height="${height}" rx="24" fill="#eaf4f1"/>
    <rect x="44" y="44" width="9" height="47" fill="#198675"/>
    ${label(76, 82, figure.title, Math.min(40, Math.floor(775 / figure.title.length)), '#136056', 700)}
    ${nodes.join('')}`)
}

const adapters = [
  {
    name: 'ordered-steps',
    match: (f: Figure) => f.kind === 'flow' || f.kind === 'architecture',
    render: (f: Figure) => stack(f, true),
    reason: '依次连接经过核对的步骤，保留方向。'
  },
  {
    name: 'comparison',
    match: (f: Figure) => f.kind === 'comparison',
    render: (f: Figure) => stack(f, false),
    reason: '并列方案独立排列，不引入先后关系。'
  }
]

export function diagram(figure: Figure) {
  const adapter = adapters.find(a => a.match(figure))
  if (!adapter)
    throw new Error('没有可用的精确绘图工具')
  return {
    svg: adapter.render(figure),
    name: adapter.name,
    reason: adapter.reason
  }
}

async function exportImage(dir: string, name: string, source: string) {
  await writeFile(join(dir, `${name}.svg`), source)
  const rendered = new Resvg(source, {
    font: { defaultFontFamily: family }
  }).render()
  const info = await sharp(rendered.asPng()).png({ compressionLevel: 9 }).toFile(join(dir, `${name}.png`))
  return { file: `images/${name}.png`, width: info.width, height: info.height }
}

export async function graphics(article: Article, out: string) {
  const dir = join(out, 'images')
  await mkdir(dir, { recursive: true })
  const images = [
    {
      ...await exportImage(dir, 'cover', coverSvg(article.cover)),
      adapter: 'cover',
      reason: '程序绘制终端和标题，不依赖外部生图服务。'
    }
  ]
  if (article.figure) {
    const result = diagram(article.figure)
    images.push({
      ...await exportImage(dir, 'figure', result.svg),
      adapter: result.name,
      reason: result.reason
    })
  }
  return images
}
