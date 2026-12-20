import type { Article } from '../editor/article.ts'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import { diagram } from './diagram.ts'
import { family, label } from './svg.ts'

export { diagram } from './diagram.ts'
export { escapeText } from './svg.ts'

const terminal = readFileSync(new URL('../../content-hub/assets/covers/01-terminal.svg', import.meta.url), 'utf8')
  .replace('font-family="Noto Sans CJK SC"', `font-family="${family}"`)

export function coverSvg(lines: Article['cover'], feature?: string) {
  const titleSize = Math.min(78, Math.floor(660 / Math.max(...lines.map(l => [...l].length))))
  const top = feature ? 188 : 226
  const text = [
    label(64, top, lines[0], titleSize, '#fbfaf6', 700),
    label(64, top + 104, lines[1], titleSize, '#c8ff70', 700)
  ]
  if (feature)
    text.push(label(68, top + 190, feature, 34, '#c5d5e6', 500))
  return terminal.replace('</svg>', () => `${text.join('')}</svg>`)
}

async function exportImage(dir: string, name: string, source: string) {
  await writeFile(join(dir, `${name}.svg`), source)
  // 正文图使用 Sharp 的文字排版，保留可变字体的标题字重。
  const input = name === 'figure'
    ? Buffer.from(source)
    : new Resvg(source, {
        font: { defaultFontFamily: family }
      }).render().asPng()
  const info = await sharp(input).png({ compressionLevel: 9 }).toFile(join(dir, `${name}.png`))
  return { file: `images/${name}.png`, width: info.width, height: info.height }
}

export async function graphics(article: Article, out: string) {
  const dir = join(out, 'images')
  await mkdir(dir, { recursive: true })
  const images = [
    {
      ...await exportImage(dir, 'cover', coverSvg(article.cover, article.coverFeature)),
      adapter: 'cover',
      reason: '使用深蓝终端底图，只叠加稿件中的封面文字。'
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
