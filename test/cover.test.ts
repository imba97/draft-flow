import { Buffer } from 'node:buffer'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { covers, coverSvg, coverTemplate } from '../src/render/cover.ts'

it('不同文章可匹配所有底图，相同标题重绘结果稳定', () => {
  const selected = new Set<string>()
  for (let i = 0; i < 64; i++) {
    const title = `测试文章 ${i}`
    selected.add(coverTemplate(title).file)
    expect(coverTemplate(title)).toBe(coverTemplate(title))
  }
  expect(selected).toEqual(new Set(covers.map(c => c.file)))
})

it.each(covers)('$name 可离线渲染，保留原有颜色和审核后的文字', async (cover) => {
  const svg = coverSvg(['示例项目', '甲乙丙丁戊己庚辛壬癸子丑'], '功能说明', cover)
  for (const color of cover.colors)
    expect(svg).toContain(color)
  expect(svg.match(/<text /g)).toHaveLength(3)
  const { data, info } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  expect(info).toMatchObject({ width: 1200, height: 510 })
  expect(data[3]).toBe(255)
})
