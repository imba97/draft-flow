import type { TextCaller } from '@ci-kit/roundtable'
import { expect, it } from 'vitest'
import { review } from '../src/editor/article.ts'
import { parts, patchBody, reviewScope } from '../src/editor/blocks.ts'
import { directions } from '../src/editor/guidance.ts'
import { approved } from '../src/editor/review.ts'
import { prepareScope } from '../src/editor/scope.ts'
import { article, checked, sources } from './article-fixture.ts'

const ok = {
  issues: [],
  resolved: [],
  note: '已核对',
  coreGap: null
}
const problem = {
  id: '设备',
  target: 'title',
  severity: '修订',
  reason: '缺设备',
  fix: '写明手机'
}
const first: TextCaller = async ({ prompt }) => ({
  value: '',
  provider: 'mock',
  model: 'mock',
  structured: {
    ...ok,
    issues: [problem],
    coverage: {
      ...checked(prompt),
      summary: ['diagram0'],
      cover: ['summary']
    }
  }
})

it('模板名在 Windows 下也能直接用于工具的枚举', () => {
  expect(directions.some(d => d.name === '旧文章重新创作')).toBe(true)
  expect(directions.every(d => d.name.trim() === d.name)).toBe(true)
})

it('只提交实际修改，原文仅保留差异，第二轮不能给未变正文新增问题', async () => {
  const prior = await review(first, article, sources, [])
  const edited = { ...article, title: '手机日志的去向' }
  const { payload, schema } = prepareScope(edited, sources, [], prior, article)
  expect(payload.article).toEqual({ title: edited.title })
  expect(payload.previousArticle).toEqual({ title: article.title })
  expect(schema.safeParse({ ...ok, coverage: {} }).success).toBe(false)
  expect(schema.safeParse({
    ...ok,
    coverage: { title: [] },
    issues: [
      { ...problem, target: 'summary' }
    ]
  }).success).toBe(false)
  const next = await review(async ({ prompt }) => ({
    value: '',
    provider: 'mock',
    model: 'mock',
    structured: {
      ...ok,
      coverage: checked(prompt),
      resolved: [
        { id: '设备', reason: '已写明手机' }
      ]
    }
  }), edited, sources, [], prior, article)
  expect(next.coverage!.checked).toEqual(['title'])
  expect(next.coverage!.reused).toContain('paragraph0')
  expect(approved([prior, next])).toBe(true)
  next.coverage!.unchecked.push('paragraph0')
  expect(approved([prior, next])).toBe(false)
})

it('未修复和漏审块必须重审，改动关联到图和依赖图的摘要，邻段只读', async () => {
  const prior = await review(first, article, sources, [])
  prior.coverage!.unchecked.push('evidence0')
  const edited = {
    ...article,
    body: article.body.replace('打开面板', '打开日志面板')
  }
  const { payload, record } = prepareScope(edited, sources, [], prior, article)
  expect(record.changed).toEqual(['paragraph2'])
  expect(record.requested).toEqual(expect.arrayContaining([
    'title',
    'paragraph2',
    'evidence0',
    'diagram0',
    'summary',
    'cover'
  ]))
  expect(payload.readOnly).toHaveProperty('paragraph1')
  expect(payload.article).not.toHaveProperty('paragraph1')
  const changed = reviewScope(article, [
    { ...sources[0]!, body: '已更新' }
  ], [], prior.coverage)
  expect(changed.record.requested).toContain('evidence1')
})

it('插入和删除不会给后文重新编号，整块修订代码、表格和列表', () => {
  const body = [
    '```ts\nlet x = 1\n\nx++\n```',
    '| 列 |\n| --- |\n| 内容 |',
    '- A\n- B',
    '末段'
  ].join('\n\n')
  const draft = { ...article, body }
  const before = reviewScope(draft, sources, [])
  const blocks = parts(draft)
  expect(blocks.filter(b => b.start !== undefined).map(b => b.kind)).toEqual([
    'fence',
    'table',
    'bullet_list',
    'paragraph'
  ])
  const edited = patchBody(body, blocks, { paragraph0: '新段\n\n另一段', paragraph2: '' })
  const { record } = reviewScope({ ...draft, body: edited }, sources, [], before.record)
  expect(record.removed).toEqual(['paragraph2'])
  expect(record.changed).toEqual(['paragraph0', 'paragraph4'])
  expect(edited.endsWith('末段')).toBe(true)
})
