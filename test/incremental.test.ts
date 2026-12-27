import type { TextCaller } from '@ci-kit/roundtable'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { review } from '../src/editor/article.ts'
import { parts, patchBody, reviewScope } from '../src/editor/blocks.ts'
import { directions } from '../src/editor/guidance.ts'
import { reviewReport } from '../src/editor/report.ts'
import { approved } from '../src/editor/review.ts'
import { prepareScope } from '../src/editor/scope.ts'
import { save } from '../src/editor/session.ts'
import { article, checked, sources, temp } from './article-fixture.ts'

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
  const { payload, schemaFor } = prepareScope(edited, sources, [], prior, article)
  const schema = schemaFor(payload.scope)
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

it('修订列表保留它和后文之间的空行，下一段仍有独立的审核编号', () => {
  for (const prefix of ['- ', '1. ']) {
    const body = `${prefix}匹配项\n${prefix}缺失项\n\n核对结果\n\n[[figure]]`
    const draft = { ...article, body }
    const { current, record } = reviewScope(draft, sources, [])
    const revised = patchBody(body, current, {
      paragraph0: `${prefix}命中项\n${prefix}缺失项`,
      paragraph1: '发送前自行核对'
    })
    expect(revised).toContain('缺失项\n\n发送前自行核对\n\n[[figure]]')
    const updated = parts({ ...draft, body: revised }, record)
    expect(updated.find(b => b.id === 'paragraph1')).toMatchObject({
      kind: 'paragraph',
      value: '发送前自行核对'
    })
    expect(updated.find(b => b.id === 'paragraph2')?.value).toBe('[[figure]]')
  }
})

it('长文同一轮分批，每个块只有一个审核方，同一问题在多个位置都能修订', async () => {
  const draft = {
    ...article,
    body: article.body + Array.from({ length: 65 }, (_, i) => `\n\n内容 ${i}`).join('')
  }
  const scanned: string[] = []
  const result = await review(async ({ prompt }) => {
    const batch = JSON.parse(prompt)
    expect(batch.scope.length).toBeLessThanOrEqual(22)
    expect(Object.keys(batch.article)).toEqual(batch.scope)
    expect(Object.keys(batch.readOnly).length).toBeGreaterThan(0)
    scanned.push(...batch.scope)
    const issues = ['summary', 'paragraph53'].filter(id => batch.scope.includes(id)).map(target => ({ ...problem, target }))
    return {
      value: '',
      model: 'mock',
      provider: 'mock',
      structured: {
        ...ok,
        issues,
        coverage: checked(prompt)
      }
    }
  }, draft, sources, [])
  expect(scanned).toEqual(parts(draft).map(b => b.id))
  expect(result.issues.map(i => i.target)).toEqual(['summary', 'paragraph53'])
  expect(new Set(result.issues.map(i => i.id)).size).toBe(2)
  expect(result.coverage!.unchecked).toEqual([])
  expect(result.pass).toBe(false)
})

it('本地报告对照实际快照，编辑没有自报改动也能看到修改', async () => {
  const out = await temp()
  const prior = await review(first, article, sources, [])
  const edited = { ...article, title: '手机日志的去向' }
  const next = await review(async ({ prompt }) => ({
    value: '',
    provider: 'mock',
    model: 'mock',
    structured: {
      ...ok,
      coverage: checked(prompt),
      resolved: [
        { id: '设备', reason: '已明确' }
      ]
    }
  }), edited, sources, [], prior, article)
  await save(out, 'article-round-1.json', article)
  await save(out, 'article-round-2.json', edited)
  await reviewReport(out, [prior, next])
  const report = await readFile(join(out, 'review.md'), 'utf8')
  expect(report).toContain('实际修改 1')
  expect(report).toContain(article.title)
  expect(report).toContain(edited.title)
  expect(report).not.toContain('打开面板')
})

it('原文相对年份同时出现在引文和正文时，程序只要求修改读者看到的段落', async () => {
  const quote = '这是一个四年前的项目'
  const draft = {
    ...article,
    body: article.body.replace('打开面板', quote),
    evidence: [
      ...article.evidence,
      { claim: '背景', source: 'S1', quote }
    ]
  }
  const result = await review(async ({ prompt }) => ({
    value: '',
    provider: 'mock',
    model: 'mock',
    structured: {
      ...ok,
      coverage: checked(prompt)
    }
  }), draft, [
    { ...sources[0]!, body: sources[0]!.body + quote, publishedOn: '2019-11-18' }
  ], [])
  expect(result.issues).toMatchObject([
    { severity: '阻断', target: 'paragraph2' }
  ])
})
