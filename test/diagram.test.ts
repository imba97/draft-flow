import type { Article } from '../src/editor/article.ts'
import { Buffer } from 'node:buffer'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { diagram } from '../src/render/diagram.ts'

const figure: NonNullable<Article['figure']> = {
  kind: 'flow',
  title: '数据处理 <A&B>',
  steps: [
    { label: '发送', detail: '读取用户选中的项目' },
    { label: '处理', detail: '列出命中项与缺失技能' },
    { label: '展示', detail: '查看处理记录' }
  ],
  sources: ['S1']
}
const groups = [
  {
    kind: 'flow',
    names: [
      'sketch',
      'terminal',
      'route',
      'ordered-steps'
    ],
    wide: ['ordered-steps', 'terminal']
  },
  {
    kind: 'architecture',
    names: [
      'blocks',
      'blueprint',
      'layers',
      'ordered-steps'
    ],
    wide: ['layers', 'ordered-steps']
  },
  {
    kind: 'comparison',
    names: [
      'panels',
      'matrix',
      'index',
      'comparison'
    ],
    wide: ['index', 'comparison']
  }
] as const

for (const { kind, names, wide } of groups) {
  const sample = { ...figure, kind }
  for (const preferred of names) {
    it(`${kind} / ${preferred} 保留节点顺序和文字，转义标题并生成微信大小限制内的 PNG`, async () => {
      const { name, svg } = diagram(sample, preferred)
      expect(name).toBe(preferred)
      expect(svg).toContain('数据处理 &lt;A&amp;B&gt;')
      const text = svg.replace(/<[^>]+>/g, '').replace(/\s/g, '')
      expect(text).toMatch(/发送读取用户选中的项目.*处理列出命中项与缺失技能.*展示查看处理记录/)
      if (kind === 'comparison') {
        expect(svg).not.toContain('<path')
        expect(text).not.toMatch(/\d/)
      }
      if (kind === 'architecture') {
        const arrow = {
          'blocks': 'H-99M-118 -17L-98 0L-118 17',
          'blueprint': 'V-11M146 -26L160 -10L174 -26',
          'layers': 'V-14M-13 -28L0 -14L13 -28',
          'ordered-steps': 'v29m-10 -9 10 10 10 -10'
        }[name as 'blocks' | 'blueprint' | 'layers' | 'ordered-steps']
        expect(svg.split(arrow)).toHaveLength(sample.steps.length)
      }
      const { info } = await sharp(Buffer.from(svg)).png().toBuffer({ resolveWithObject: true })
      expect(info.width).toBe(900)
      expect(info.size).toBeLessThan(1000000)
    })
  }

  it(`${kind} 自动选版可复现，不同内容有多种版式`, () => {
    const selected = new Set<string>()
    for (let i = 1; i <= 32; i++) {
      const f = { ...sample, title: `示例 ${i}` }
      const output = diagram(f)
      expect(diagram(f)).toEqual(output)
      selected.add(output.name)
    }
    expect(selected).toEqual(new Set<string>(names))
  })

  it(`${kind} 长说明自动换版，最大长度的六项图完整折行`, () => {
    const step = {
      label: '步'.repeat(18),
      detail: '字'.repeat(30)
    }
    const long = {
      ...sample,
      title: '图'.repeat(24),
      steps: Array.from<typeof step>({ length: 6 }).fill(step)
    }
    for (const name of names) {
      const result = diagram(long, name)
      expect(wide).toContain(result.name)
      expect(result.svg.match(/字/g)).toHaveLength(180)
      expect(result.svg.match(/步/g)).toHaveLength(108)
      expect(result.svg).not.toContain('字'.repeat(25))
    }
  })
}

it('忽略不适用的偏好，过多步骤和长标识符不挤入横排', () => {
  expect(diagram({ ...figure, kind: 'comparison' }, 'route').svg).not.toContain('<path')
  expect(diagram({ ...figure, kind: 'architecture' }, 'terminal').name).not.toBe('terminal')
  expect(diagram({
    ...figure,
    steps: [
      ...figure.steps,
      ...figure.steps
    ]
  }, 'sketch').name).not.toBe('sketch')
  expect(diagram({
    ...figure,
    steps: [
      {
        label: '名称',
        detail: 'W'.repeat(30)
      },
      ...figure.steps.slice(1)
    ]
  }, 'sketch').name).not.toBe('sketch')
})
