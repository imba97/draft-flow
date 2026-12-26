import type { Article } from '../src/editor/article.ts'
import { expect, it } from 'vitest'
import { articleSchema, blockingIssues, excerpt, review, reviewedHash, savedArticleSchema, verify } from '../src/editor/article.ts'
import { coverSvg, diagram } from '../src/render/graphics.ts'
import { article, checked, sources } from './article-fixture.ts'

it('新稿限制文章和封面标题，旧稿可以继续修订，过长的小字自动省略', () => {
  const old = {
    ...article,
    title: '长'.repeat(33)
  }
  expect(savedArticleSchema.parse(old).title).toBe(old.title)
  expect(articleSchema.safeParse(old).success).toBe(false)
  expect(articleSchema.parse({
    ...article,
    title: '长'.repeat(32)
  }).title).toHaveLength(32)
  expect(articleSchema.safeParse({ ...article, title: '项目：功能' }).success).toBe(false)
  expect(articleSchema.safeParse({
    ...article,
    cover: ['项目:', '功能']
  }).success).toBe(false)
  expect(articleSchema.parse({
    ...article,
    coverFeature: '长'.repeat(11)
  }).coverFeature).toBeUndefined()
})

it('封面只显示稿件指定的两行标题和可选特性，不附加模板文案', () => {
  const lines: Article['cover'] = ['Offer Hunter', '看 JD 匹配度']
  const texts = (feature?: string) => Array.from(coverSvg(lines, feature).matchAll(/<text [^>]*>([^<]*)<\/text>/g), m => m[1])
  expect(texts()).toEqual(lines)
  expect(texts('生成打招呼语')).toEqual([...lines, '生成打招呼语'])
  expect(texts('A&B')).toContain('A&amp;B')
})

it('封面小字允许概括，纳入稿件校验并拦截旧模板标语', () => {
  const copy = { ...article, coverFeature: '打开面板' }
  expect(blockingIssues(copy, sources)).toEqual([])
  expect(reviewedHash(copy, sources, [])).not.toBe(reviewedHash(article, sources, []))
  expect(blockingIssues({ ...article, coverFeature: '本地启动' }, sources)).toEqual([])
  expect(blockingIssues({
    ...article,
    cover: ['记录开发，', '也记录折腾。']
  }, sources).join()).toContain('固定口号')
})

it('彩蛋只接受相邻的多角色原话，无法核对时省略', () => {
  const lines = [
    { name: '新八', content: '按钮没反应？' },
    { name: '神乐', content: '点到屏幕外了。' }
  ]
  expect(excerpt(article, lines)).toEqual([])
  expect(excerpt({
    ...article,
    aside: [0, 1]
  }, lines)).toEqual(lines)
  expect(excerpt({
    ...article,
    aside: [0, 2]
  }, lines)).toEqual([])
})

it('强制逐字引文、图位与来源一致', () => {
  expect(verify(article, sources)).toEqual([])
  const errors = verify({ ...article, body: '没有图位' }, [])
  expect(errors.join()).toMatch(/图位.*S1 不存在.*逐字引文/)
})

it('允许命令里的尖括号和注释，拦截正文里的 HTML、图片和一级标题', () => {
  const check = (text: string) => verify({ ...article, body: `${article.body}\n\n${text}` }, sources)
  expect(check('~~~bash\n# 指定设备\nnpx flash-debug --device <device-id>\n~~~')).toEqual([])
  expect(check('参数 `<device-id>` 指设备编号')).toEqual([])
  for (const text of ['# 重复标题', '正文 <b>HTML</b>', '![图](https://example.com/a.png)'])
    expect(check(text).join()).toMatch(/HTML/)
})

it('检查读者能看到的套话，保留审核用的原文和修订记录', () => {
  const copy: Article = {
    ...article,
    title: '卡在哪儿',
    summary: '先别猜',
    cover: ['怎么做', '接住'],
    body: `${article.body}谁来**接**`,
    figure: { ...article.figure!, title: '哪一个' }
  }
  const issues = verify(copy, sources, [
    { name: '新八', content: '那一句' }
  ])
  for (const phrase of [
    '卡在哪儿',
    '先别猜',
    '怎么做',
    '接住',
    '谁来接',
    '哪一个',
    '那一句'
  ])
    expect(issues.join()).toContain(phrase)
  expect(verify({
    ...article,
    changes: ['删去“先别猜”']
  }, sources)).toEqual([])
})

it('直接介绍工具，拒绝生造的动宾搭配和替读者预设情绪的开头', () => {
  const copy: Article = {
    ...article,
    title: '一个随时启动的日志收集工具',
    cover: ['flash-debug', '随时启动的日志收集工具']
  }
  expect(verify(copy, sources)).toEqual([])
  const issues = verify({
    ...copy,
    title: '功能不生效后，我给独立模块补了硬边界',
    body: `最让人意外的，竟然是这次更新。\n\n${copy.body}`
  }, sources)
  expect(issues.join()).toMatch(/标题.*补了硬边界.*正文.*最让人意外的/)
})

it('即使事实正确且没命中禁用词，正文的空泛感悟也会退回修订', async () => {
  const copy = { ...article, body: `${article.body}\n\n让每一次探索都更有温度。` }
  expect(verify(copy, sources)).toEqual([])
  const result = await review(async ({ schema, prompt }) => {
    expect(schema?.required).toEqual(expect.arrayContaining(['issues', 'resolved', 'coreGap']))
    return {
      provider: 'mock',
      model: 'test',
      value: '',
      structured: {
        coverage: checked(prompt),
        issues: [
          {
            id: '空泛结尾',
            severity: '修订',
            target: 'paragraph3',
            reason: '“更有温度”与示例无关',
            fix: '停在打开面板这一步'
          }
        ],
        resolved: [],
        coreGap: null,
        note: '事实有依据'
      }
    }
  }, copy, sources, [])
  expect(result.pass).toBe(false)
  expect(result.issues[0]?.reason).toMatch(/更有温度/)
})

it('并列对比不引入流程箭头，拒绝 SVG 注入', () => {
  const fig = { ...article.figure!, title: '<script>测试</script>' }
  expect(diagram(fig).svg).toContain('<path')
  const output = diagram({ ...fig, kind: 'comparison' })
  expect(output.svg).not.toContain('<path')
  expect(output.svg).not.toContain('<script>')
  expect(output.svg).toContain('&lt;script&gt;')
})
