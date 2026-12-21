import type { Article } from '../src/editor/article.ts'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { articleSchema, blockingIssues, excerpt, review, reviewedHash, savedArticleSchema, verify } from '../src/editor/article.ts'
import { compose, save } from '../src/editor/compose.ts'
import { banner } from '../src/editor/desk.ts'
import { locate, reviseParts } from '../src/editor/revise.ts'
import { coverSvg, diagram } from '../src/render/graphics.ts'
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
  const result = await review(async ({ schema }) => {
    expect(schema?.required).toEqual(expect.arrayContaining(['issues', 'resolved', 'coreGap']))
    return {
      provider: 'mock',
      model: 'test',
      value: '',
      structured: {
        issues: [
          {
            id: '空泛结尾',
            severity: '修订',
            target: '正文“更有温度”',
            reason: '与示例无关',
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
  expect(result.issues[0]?.target).toMatch(/正文.*更有温度/)
})

it('并列对比不引入流程箭头，拒绝 SVG 注入', () => {
  const fig = { ...article.figure!, title: '<script>测试</script>' }
  expect(diagram(fig).svg).toContain('<path')
  const output = diagram({ ...fig, kind: 'comparison' })
  expect(output.svg).not.toContain('<path')
  expect(output.svg).not.toContain('<script>')
  expect(output.svg).toContain('&lt;script&gt;')
})

it('手动修稿保留旧稿，首轮退回后复审通过就停止，允许无正文图', async () => {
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
      issues: [
        {
          id: '隐去用途',
          severity: '修订',
          target: '标题',
          reason: '标题故意隐去工具用途',
          fix: '改用原题'
        }
      ],
      resolved: [],
      coreGap: null,
      note: '需修订'
    },
    {
      ...edited,
      title: '修改标题',
      changes: ['R1-1 修改标题']
    },
    {
      issues: [],
      resolved: [
        { id: '隐去用途', reason: '标题已说明用途' }
      ],
      coreGap: null,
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
        : 'resolved')
      const input = JSON.parse(prompt)
      if (answers.length === 2)
        expect(input.review.issues[0].reason).toContain('标题故意隐去工具用途')
      if (answers.length === 1) {
        expect(input.previous.issues[0].number).toBe('R1-1')
        expect(input.previousArticle.title).toBe(article.title)
        expect(input.article.changes).toEqual(['R1-1 修改标题'])
      }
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
  expect(page).toContain('wechat.html')
  expect(await readFile(join(out, 'wechat.html'), 'utf8')).toContain('延伸阅读')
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
        issues: [],
        round: 1,
        changes: [],
        resolved: [],
        coreGap: null,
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

const finding = {
  id: '把建议写成亲历',
  severity: '阻断',
  target: '我的做法',
  reason: '没有个人经历的依据',
  fix: '改成可以这样做'
}

async function simulate(...reports: Record<string, unknown>[]) {
  const revise = await temp()
  const out = await temp()
  await save(revise, 'article.json', article)
  await save(revise, 'sources.json', sources)
  const phases: string[] = []
  const session = await compose({
    out,
    log: () => {},
    call: async ({ prompt, schema }) => {
      const input = JSON.parse(prompt)
      const writing = Boolean(schema?.properties.body)
      if (!writing)
        phases.push(input.phase)
      const structured = writing
        ? {
            ...article,
            changes: [`第 ${phases.length + 1} 次修订`]
          }
        : {
            note: '已核对',
            issues: [],
            resolved: [],
            coreGap: null,
            ...reports.shift()
          }
      return {
        value: '',
        structured,
        provider: 'mock',
        model: 'test'
      }
    }
  }, { revise, instruction: '按原文核实', roundtable: false })
  return { out, phases, reviews: session!.reviews }
}

it('只剩建议时首轮即通过，保留建议供作者查看', async () => {
  const { reviews } = await simulate({
    issues: [
      { ...finding, severity: '建议', reason: '可增加一个例子' }
    ]
  })
  expect(reviews).toHaveLength(1)
  expect(reviews[0]).toMatchObject({
    pass: true,
    issues: [
      { number: 'R1-1', severity: '建议' }
    ]
  })
})

it('重复项按最严重的等级合并，漏报不能清掉阻断项，第三轮停止', async () => {
  const { reviews, phases, out } = await simulate({
    issues: [
      { ...finding, severity: '修订' },
      { ...finding, id: '无依据的个人经历', target: '「我的做法」' },
      { ...finding, reason: '缺少原话' }
    ]
  }, {}, {})
  expect(phases).toEqual(['全面审核', '修订复核', '最终核对'])
  for (const r of reviews) {
    expect(r.pass).toBe(false)
    expect(r.issues).toHaveLength(1)
    expect(r.issues[0]).toMatchObject({ severity: '阻断', number: 'R1-1' })
    expect(JSON.parse(await readFile(join(out, `article-round-${r.round}.json`), 'utf8')).changes).toEqual(r.changes)
  }
})

it('第三轮解决阻断后允许保留非阻断修订项，编号不变', async () => {
  const revision = {
    ...finding,
    id: '图示范围',
    target: '流程图',
    severity: '修订'
  }
  const { reviews } = await simulate({
    issues: [finding, revision]
  }, {
    issues: [revision],
    resolved: [
      { id: finding.id, reason: '改为客观描述' }
    ]
  }, {
    issues: [revision]
  })
  expect(reviews.map(r => r.pass)).toEqual([false, false, true])
  expect(reviews[2]?.issues).toMatchObject([
    { number: 'R1-2', severity: '修订' }
  ])
})

it('核心材料无法支撑时不再调用编辑', async () => {
  const { reviews } = await simulate({ coreGap: '没有该项目的介绍或文档' })
  expect(reviews).toHaveLength(1)
  expect(reviews[0]?.pass).toBe(false)
})

it('程序校验的独立阻断项不会互相合并或被模型放行', async () => {
  const result = await review(async () => ({
    value: '',
    provider: 'mock',
    model: 'test',
    structured: {
      issues: [],
      resolved: [],
      coreGap: null,
      note: '未见问题'
    }
  }), {
    ...article,
    body: article.body.replace('[[figure]]', '')
  }, [], [])
  expect(result.pass).toBe(false)
  expect(result.issues.length).toBeGreaterThan(1)
  expect(result.issues.every(i => i.severity === '阻断')).toBe(true)
})

it('审核接受有来源的概括，自动省略未核实的小字，哈希与最终稿一致', async () => {
  for (const source of ['S1', 'S9', null]) {
    const result = await review(async ({ prompt }) => {
      expect(JSON.parse(prompt).instruction).toBe('作者给的定位')
      return {
        value: '',
        provider: 'mock',
        model: 'test',
        structured: {
          issues: source === null
            ? [
                { ...finding, target: 'coverFeature：“隧道传输”' }
              ]
            : [],
          resolved: [],
          coreGap: '无',
          coverFeatureSource: source,
          note: '核对原文'
        }
      }
    }, { ...article, coverFeature: '通过隧道传日志' }, sources, [], undefined, undefined, '作者给的定位')
    expect(result.article.coverFeature).toBe(source === 'S1'
      ? '通过隧道传日志'
      : undefined)
    expect(result.coreGap).toBeNull()
    expect(result.pass).toBe(true)
    expect(result.hash).toBe(reviewedHash(result.article, sources, []))
  }
})

it('标题提前校验长度，模型和程序重复报告时保留一项', async () => {
  const copy = {
    ...article,
    title: '长'.repeat(33)
  }
  expect(blockingIssues({
    ...copy,
    title: '长'.repeat(32)
  }, sources)).toEqual([])
  const result = await review(async ({ prompt }) => {
    const [check] = JSON.parse(prompt).checks
    return {
      value: '',
      provider: 'mock',
      model: 'test',
      structured: {
        issues: [
          {
            ...finding,
            id: check.id,
            target: '标题',
            reason: '超出标题长度'
          },
          {
            ...finding,
            id: '标题过长',
            target: '标题',
            reason: check.reason
          }
        ],
        resolved: [],
        coreGap: 'null',
        note: '需要缩短'
      }
    }
  }, copy, sources, [])
  expect(result.issues).toHaveLength(1)
  expect(result.issues[0]?.reason).toContain('32')
  expect(result.pass).toBe(false)
  expect(result.coreGap).toBeNull()
})

it('局部修订仅提交请求字段，保留原稿的全部其他内容', async () => {
  const issue = {
    id: '用途',
    number: 'R1-1',
    target: '标题',
    severity: '修订' as const,
    reason: '缺对象',
    fix: '增加设备'
  }
  const task = {
    previous: article,
    outline: {
      genre: '工具分享' as const,
      sections: [],
      gap: '',
      target: [800, 1200]
    },
    sources,
    angle: '设备日志',
    review: {
      hash: 'x',
      coreGap: null,
      changes: [],
      note: '修改标题',
      pass: false,
      round: 1,
      issues: [issue],
      resolved: []
    }
  }
  const scope = locate(task)!
  const result = await reviseParts(async ({ schema }) => {
    expect(Object.keys(schema!.properties)).toEqual(['title'])
    return {
      value: '',
      structured: { title: '手机日志的去向' },
      model: 'test',
      provider: 'test'
    }
  }, task, scope)
  expect(result).toEqual({
    ...article,
    title: '手机日志的去向',
    changes: ['R1-1 修订标题']
  })
  issue.target = '图1'
  expect(Object.keys(locate(task)!.shape)).toEqual(['diagram0'])
  issue.target = '用手机发出一条测试日志'
  expect(locate(task)).toBeUndefined()
  issue.target = '单独一段的内容'
  task.previous = { ...article, body: `${article.body}\n\n单独一段的内容` }
  expect(Object.keys(locate(task)!.shape)).toEqual(['paragraph3'])
  task.previous = { ...article, body: `${article.body}\n\n~~~js\nfirst\n\n单独一段的内容\n\nlast\n~~~` }
  expect(locate(task)).toBeUndefined()
})
