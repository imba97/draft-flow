import type { Article } from '../editor/article.ts'
import { Buffer } from 'node:buffer'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import { coverSvg, coverTemplate } from './cover.ts'
import { diagram } from './diagram.ts'
import { figureName, figures } from './media.ts'
import { family } from './svg.ts'

export { coverSvg } from './cover.ts'
export { diagram } from './diagram.ts'
export { escapeText } from './svg.ts'

async function exportImage(dir: string, name: string, source: string) {
  await writeFile(join(dir, `${name}.svg`), source)
  // 优先用 Sharp 保留可变字体的字重，无法解码 SVG 时改用 Resvg。
  const render = (input: Buffer) => sharp(input).png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true })
  const { data, info } = await render(Buffer.from(source)).catch(() => render(new Resvg(source, {
    font: { defaultFontFamily: family }
  }).render().asPng()))
  await writeFile(join(dir, `${name}.png`), data)
  return { file: `images/${name}.png`, width: info.width, height: info.height }
}

export async function graphics(article: Article, out: string) {
  const dir = join(out, 'images')
  await mkdir(dir, { recursive: true })
  const template = coverTemplate(article.title)
  const cover = {
    ...await exportImage(dir, 'cover', coverSvg(article.cover, article.coverFeature, template)),
    adapter: 'cover',
    template: template.file,
    reason: `使用${template.name}底图，只叠加稿件中的封面文字。`
  }
  const images = await Promise.all(figures(article).map(async (figure, index) => {
    const result = diagram(figure)
    return {
      ...await exportImage(dir, figureName(index), result.svg),
      adapter: result.name,
      reason: result.reason
    }
  }))
  return [cover, ...images]
}
