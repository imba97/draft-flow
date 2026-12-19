import type { Article } from '../src/editor/article.ts'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { excerpt, review, verify } from '../src/editor/article.ts'
import { compose, save } from '../src/editor/compose.ts'
import { banner } from '../src/editor/desk.ts'
import { diagram } from '../src/render/graphics.ts'
import { render } from '../src/render/preview.ts'

const dirs: string[] = []
async function temp() {
  const dir = await mkdtemp(join(tmpdir(), 'draft-flow-'))
  dirs.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true })
})

const sources = [
  {
    id: 'S1',
    title: '笔记',
    url: 'https://imba97.com/post/821',
    body: '本地启动服务，日志通过隧道传输。'
  }
]
const article: Article = {
  title: '一条日志的去向',
  summary: '聊聊日志上报',
  cover: ['临时日志', '去了哪里'],
  body: `${'用手机发出一条测试日志。'.repeat(10)}\n\n[[figure]]\n\n打开面板。`,
  figure: {
    title: '手机到本机',
    kind: 'flow',
    steps: [
      { label: '发送', detail: '请求' },
      { label: '接收', detail: '面板' }
    ],
    sources: ['S1']
  },
  evidence: [
    { claim: '本地启动', source: 'S1', quote: '本地启动服务' },
    { claim: '通过隧道', source: 'S1', quote: '日志通过隧道传输' }
  ],
  changes: []
}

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
  const result = await review(async ({ schema }) => {
    expect(schema?.required).toEqual(expect.arrayContaining(['titleIssues', 'bodyIssues']))
    return {
      provider: 'mock',
      model: 'test',
      value: '',
      structured: {
        pass: true,
        issues: [],
        titleIssues: [],
        bodyIssues: ['“更有温度”与示例无关，停在打开面板这一步'],
        note: '事实有依据'
      }
    }
  }, copy, sources, [])
  expect(result.pass).toBe(false)
  expect(result.issues.join()).toMatch(/正文.*更有温度/)
})

it('并列对比不引入流程箭头，拒绝 SVG 注入', () => {
  const fig = { ...article.figure!, title: '<script>测试</script>' }
  expect(diagram(fig).svg).toContain('<path')
  const output = diagram({ ...fig, kind: 'comparison' })
  expect(output.svg).not.toContain('<path')
  expect(output.svg).not.toContain('<script>')
  expect(output.svg).toContain('&lt;script&gt;')
})

it('手动修稿保留旧稿，首次审核退回后只追加一轮，允许无正文图', async () => {
  const revise = await temp()
  const out = await temp()
  await save(revise, 'article.json', article)
  const dated = sources.map(s => ({ ...s, publishedOn: '2025-11-18' }))
  await save(revise, 'sources.json', dated)
  const edited = {
    ...article,
    body: article.body.replace('[[figure]]', ''),
    figure: null
  }
  const answers = [
    edited,
    {
      pass: true,
      issues: [],
      titleIssues: ['标题故意隐去工具用途，改用原题'],
      bodyIssues: [],
      note: '需修订'
    },
    { ...edited, title: '修改标题' },
    {
      pass: true,
      issues: [],
      titleIssues: [],
      bodyIssues: [],
      note: '已修订'
    }
  ]
  const dates: string[] = []
  const result = await compose({
    out,
    log: () => {},
    call: async ({ prompt, system, schema }) => {
      expect(system).toMatch(/本次写稿日期为 \d{4}-\d{2}-\d{2}/)
      expect(schema?.properties).toHaveProperty(answers.length % 2 === 0
        ? 'body'
        : 'pass')
      const input = JSON.parse(prompt)
      if (answers.length === 2)
        expect(input.review.issues.join()).toContain('标题故意隐去工具用途')
      dates.push(input.sources[0].publishedOn)
      return {
        value: '',
        structured: answers.shift(),
        provider: 'mock',
        model: 'test'
      }
    }
  }, { revise, instruction: '去掉图', roundtable: false })
  expect(dates).toEqual(Array.from({ length: 4 }).fill('2025-11-18'))
  expect(result?.sources).toEqual(dated)
  expect(result?.meetings).toHaveLength(0)
  expect(result?.article.author).toBe('imba久期BOT')
  expect(result?.article.title).toBe('修改标题')
  expect(result?.reviews.map(r => r.pass)).toEqual([false, true])
  expect(JSON.parse(await readFile(join(revise, 'article.json'), 'utf8'))).toEqual(article)
  await render(result!, out)
  const page = await readFile(join(out, 'preview.html'), 'utf8')
  expect(page).toContain('imba久期BOT')
  expect(await readFile(join(out, 'article.md'), 'utf8')).toContain('imba久期BOT')
  for (const file of ['draft.json', 'article.json'])
    expect(JSON.parse(await readFile(join(out, file), 'utf8')).author).toBe('imba久期BOT')
  expect(page).not.toContain('images/figure.png')
  expect(page).not.toContain(banner)
})

it('编辑服务中断时留下可以重新修订的未审核稿', async () => {
  const revise = await temp()
  const out = await temp()
  await save(revise, 'article.json', article)
  await save(revise, 'sources.json', sources)
  const result = await compose({
    out,
    log: () => {},
    call: async () => { throw new Error('文本模型回复不完整') }
  }, { revise, instruction: '试改', roundtable: false })
  expect(result?.reviews.at(-1)?.pass).toBe(false)
  expect(result?.warnings).toHaveLength(1)
  expect(JSON.parse(await readFile(join(out, 'article.json'), 'utf8'))).toEqual({ ...article, author: 'imba久期BOT' })
})

it('预览中隔离内部审核和圆桌，正文只用本地图，横幅只用 ci-kit 地址', async () => {
  const transcript = await temp()
  await mkdir(join(transcript, 'roundtable'))
  await save(transcript, 'draft.json', article)
  await render({
    article: { ...article, author: 'imba久期BOT', body: `${article.body}\n\n<script>test</script> ![x](https://invalid.example)` },
    sources,
    warnings: [],
    reviews: [
      {
        hash: '',
        pass: false,
        issues: ['异常'],
        note: '检查'
      }
    ],
    meetings: [
      {
        stage: 'article',
        title: '读稿',
        status: 'completed',
        lines: [
          { name: '银时', content: '一句吐槽' }
        ]
      }
    ]
  }, transcript)
  const page = await readFile(join(transcript, 'preview.html'), 'utf8')
  expect(page).toContain('审核未通过')
  expect(page).toContain('images/figure.png')
  expect(page).toContain(banner)
  expect(page).not.toContain('<script>')
  expect(page).not.toContain('src="https://invalid.example')
  expect(await readFile(join(transcript, 'article.md'), 'utf8')).not.toContain('一句吐槽')
  expect(await readFile(join(transcript, 'roundtable/index.md'), 'utf8')).toContain('一句吐槽')
})
