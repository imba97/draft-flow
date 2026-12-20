import type { Article } from '../editor/article.ts'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { units } from './diagram-layout.ts'
import { family, label } from './svg.ts'

export const covers = [
  {
    file: 'terminal.svg',
    name: '深蓝终端',
    colors: ['#fbfaf6', '#c8ff70', '#c5d5e6']
  },
  {
    file: 'dot-wave.png',
    name: '暗夜点阵',
    colors: ['#c8ff70', '#ffffff', '#94efe7']
  },
  {
    file: 'paper-collage.png',
    name: '蓝调拼贴',
    colors: ['#103bbd', '#151c38', '#33466a']
  },
  {
    file: 'pixel-sunset.png',
    name: '像素黄昏',
    colors: ['#ffe697', '#ffffff', '#fff3ce']
  }
] as const

export function coverTemplate(title: string) {
  const index = createHash('sha256').update(title).digest()[0]! % covers.length
  return covers[index]!
}

export function coverSvg(lines: Article['cover'], feature?: string, template: typeof covers[number] = covers[0]) {
  const { file, colors } = template
  const asset = readFileSync(new URL(`../../content-hub/assets/covers/${file}`, import.meta.url))
  // 内嵌底图，离线打开 SVG 时不依赖仓库目录。
  const base = file.endsWith('.svg')
    ? asset.toString().replace('font-family="Noto Sans CJK SC"', `font-family="${family}"`)
    : `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1200" height="510" font-family="${family}">
         <image width="1200" height="510" preserveAspectRatio="xMidYMid slice" xlink:href="data:image/png;base64,${asset.toString('base64')}"/>
       </svg>`
  const y = (feature ? 184 : 226) - (file === 'pixel-sunset.png'
    ? 32
    : 0)
  const text = lines.map((line, i) => label(68, y + i * 102, line, Math.min(78, Math.floor(606 / units(line))), colors[i]!, 800))
  if (feature)
    text.push(label(71, y + 187, feature, 35, colors[2], 600))
  return base.replace('</svg>', () => `${text.join('')}</svg>`)
}
