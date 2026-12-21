import { Buffer } from 'node:buffer'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import { expand } from '../src/collect/online.ts'
import { catalog, publicSources } from '../src/collect/research.ts'
import { blockingIssues, review, rules } from '../src/editor/article.ts'
import { compose, save } from '../src/editor/compose.ts'
import { relevant } from '../src/editor/context.ts'
import { directions, guide, preferences } from '../src/editor/guidance.ts'
import { measure, outline, research } from '../src/editor/plan.ts'
import { confirmed } from '../src/editor/review.ts'
import { read } from '../src/editor/session.ts'
import { describe, passages } from '../src/editor/write.ts'
import { diagram } from '../src/render/diagram.ts'

const dirs: string[] = []

it('跨轮保留已核实的修订依据，排除格式校验与重新打开的问题', () => {
  const fact = { id: '输入长度', reason: '超过上限时会截断' }
  const other = { id: '构建步骤', reason: '已补构建命令' }
  const report = {
    hash: 'first',
    round: 1,
    pass: false,
    changes: [],
    coreGap: null,
    note: '核对',
    issues: [],
    resolved: [
      fact,
      other,
      { id: '校验-排版', reason: '格式通过' }
    ]
  }
  expect(confirmed([report])).toEqual([fact, other])
  expect(confirmed([
    report,
    {
      ...report,
      round: 2,
      issues: [
        {
          ...other,
          number: 'R2-1',
          severity: '修订',
          target: '安装',
          fix: '请重新核实'
        }
      ],
      resolved: []
    }
  ])).toEqual([fact])
})

async function temp() {
  const dir = await mkdtemp(join(tmpdir(), 'flow-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(dirs.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

const repo = 'https://github.com/example/project'
const sources = [
  {
    id: 'S1',
    title: '说明',
    url: repo,
    body: '浏览器侧边栏里查看结果。\n可指定读取文件。'
  }
]
const context = { sources, angle: '从文件查看结果' }
const plan = {
  genre: '软件介绍' as const,
  gap: '',
  sections: [
    {
      focus: '用法',
      sources: ['S1'],
      words: 1200
    }
  ],
  target: [1200, 2000]
}

function reply(structured: Record<string, unknown>) {
  return {
    provider: 'test',
    model: 'demo',
    value: '',
    structured,
    usage: { input: 11, output: 5 }
  }
}
function api(value: string) {
  return Response.json({
    encoding: 'base64',
    content: Buffer.from(value).toString('base64')
  })
}

it('选题后的 README 同样重试临时故障并回退到 GitHub API', async () => {
  const fetch = vi.fn()
    .mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce(new Response('', { status: 502 }))
    .mockResolvedValueOnce(api('安装说明\nAPI_KEY=example'))
  vi.stubGlobal('fetch', fetch)
  const result = await expand({
    repo,
    title: '项目',
    id: 'project',
    summary: '说明'
  }, [])
  expect(fetch.mock.calls.at(-1)?.[0]).toBe('https://api.github.com/repos/example/project/readme')
  expect(result[0]).toMatchObject({ url: repo, body: '安装说明' })
})

it('只读查证限制目录、大小、索引和版本，查证资料不混入公开链接', async () => {
  const sha = 'f'.repeat(40)
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({
    sha,
    tree: [
      'app.ts',
      'src/.secret.ts',
      '.env',
      '../leak.md',
      'node_modules/a.py',
      'dist/build.ts',
      'README.md'
    ]
      .map(path => ({ path, size: 500, type: 'blob' }))
      .concat([
        { path: 'big.ts', size: 900000, type: 'blob' }
      ])
  })).mockResolvedValueOnce(api('export const demo = true\npassword=secret'))
  vi.stubGlobal('fetch', fetch)
  const files = await catalog(repo, [])
  expect(files.files).toEqual(['GitHub Releases', 'app.ts'])
  const result = await research(async () => reply({
    questions: ['具体实现'],
    indices: [1, 1, 999]
  }), context, files, [])
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch.mock.calls.at(-1)?.[0]).toBe(`https://api.github.com/repos/example/project/contents/app.ts?ref=${sha}`)
  expect(result.sources[1]).toMatchObject({ id: 'S2', body: 'export const demo = true' })
  expect(publicSources(result.sources)).toEqual(sources)
})

it('实际写作和审核加载偏好，过少的材料不能直接成文', async () => {
  for (const task of ['write', 'review'] as const)
    expect(rules(task)).toMatch(/800～1500[\s\S]*八成[\s\S]*段末不加句号/)
  const result = await outline(async () => reply({ genre: '软件介绍', sections: plan.sections, gap: '' }), context, [])
  expect(result.gap).toContain('只有简短素材')
  expect(result.target).toEqual([1200, 2000])
  expect(measure('## 用法\n\n**打开** AI 面板\n\n[[figure]]\n\n~~~sh\n代码块不计入\n~~~')).toMatchObject({ han: 6, words: 7 })
})

it('逐字引用由程序截取，未选配图时不向模型要求 figure', async () => {
  const body = '打开浏览器侧边栏后查看结果。'.repeat(10)
  const article = await describe(async ({ schema }) => {
    expect(schema?.properties).not.toHaveProperty('figure')
    expect(schema?.properties).not.toHaveProperty('body')
    return reply({
      title: '查看结果',
      summary: '指定文件',
      cover: ['查看', '结果'],
      evidence: [
        { claim: '面板', index: 0 },
        { claim: '指定', index: 1 }
      ]
    })
  }, { ...context, outline: plan }, body)
  expect(article.figure).toBeNull()
  expect(article.body).toBe(body)
  expect(blockingIssues(article, sources)).toEqual([])
  const long = '连续内容'.repeat(200)
  for (const { quote } of passages([
    { ...sources[0]!, body: long }
  ])) {
    expect(quote.length).toBeLessThanOrEqual(120)
    expect(long).toContain(quote)
  }
})

it.each([
  [1, 3],
  [2, 2],
  [3, 1],
  [3, 2]
])('分支图 %i 个输入和 %i 个输出可读，箭头不串联分支', async (inputs, outputs) => {
  const steps = Array.from({ length: inputs + outputs + 1 }, () => ({
    label: '名'.repeat(18),
    detail: '文'.repeat(30)
  }))
  const fig = {
    title: '输入 <&> 输出',
    kind: 'branch' as const,
    inputs,
    steps,
    sources: ['S1']
  }
  const { svg } = diagram(fig)
  expect(svg).toContain('&lt;&amp;&gt;')
  expect(svg.match(/文/g)).toHaveLength(30 * steps.length)
  expect(svg.match(/m-10 -12/g)).toHaveLength(outputs + 1)
  expect(() => diagram({ ...fig, inputs: 0 })).toThrow()
  const png = await sharp(Buffer.from(svg)).png().toBuffer()
  expect(png.length).toBeLessThan(1000000)
})

it('中断后续跑复用大纲、正文与审核，补查和修订共用三轮额度', async () => {
  const dir = await temp()
  const out = await temp()
  const body = '在侧边栏用指定文件查看结果。'.repeat(100)
  const metadata = {
    title: '在侧边栏看结果',
    summary: '指定文件',
    cover: ['查看', '结果'],
    evidence: [
      { claim: '面板', index: 0 },
      { claim: '指定', index: 1 }
    ]
  }
  const article = {
    ...metadata,
    body,
    changes: [],
    figure: null,
    evidence: metadata.evidence.map(e => ({
      claim: e.claim,
      ...passages(sources)[e.index]!
    }))
  }
  const issue = {
    id: '例子',
    severity: '修订',
    target: '正文',
    reason: '缺实际例子',
    fix: '对照使用示例'
  }
  const previous = {
    hash: 'first',
    issues: [
      { ...issue, number: 'R1-1' }
    ],
    round: 1,
    pass: false,
    research: '查一下示例',
    coreGap: null,
    changes: [],
    resolved: [],
    note: '需补充'
  }
  await save(dir, 'article.json', article)
  await save(dir, 'sources.json', sources)
  await save(dir, 'review.json', {
    reviews: [previous]
  })
  await save(dir, 'outline.json', plan)
  await save(dir, 'catalog.json', {
    repo: 'example/project',
    revision: 'f'.repeat(40),
    files: ['example.ts']
  })
  const fetch = vi.fn(async () => api('演示如何查看结果'))
  vi.stubGlobal('fetch', fetch)
  const options = { revise: dir, instruction: '讲清用法', roundtable: false }
  const first = await compose({
    out,
    log: () => {},
    call: async ({ schema }) => {
      if (schema?.properties.questions) {
        return reply({
          questions: ['例子'],
          indices: [0]
        })
      }
      if (!schema) {
        return {
          ...reply({}),
          value: body
        }
      }
      throw new Error('中断')
    }
  }, options)
  expect(first?.reviews.at(-1)?.pass).toBe(false)
  expect(first?.reviews.at(-1)?.hash).toBe('')
  const resumed = await compose({
    out,
    log: () => {},
    call: async ({ schema, prompt }) => {
      if (schema?.properties.title)
        return reply(metadata)
      const data = JSON.parse(prompt)
      expect(data.sources[1].title).toBe('example.ts')
      expect(data.round).toBe(2)
      return reply({
        issues: [],
        resolved: [
          { id: '例子', reason: '已补充' }
        ],
        note: '通过',
        coreGap: null
      })
    }
  }, options)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(resumed?.metrics.stages.find(s => s.name === 'edit-2-body')).toMatchObject({ calls: 1, inputTokens: 11, outputTokens: 5 })
  expect(resumed?.reviews.map(r => r.pass)).toEqual([false, true])
  expect(await read(out, 'metrics.json')).toMatchObject({
    calls: 5,
    failedCalls: 1,
    completedReviews: 2,
    inputTokens: 44,
    outputTokens: 20
  })
  await save(out, 'review.json', {
    reviews: [previous, previous, previous]
  })
  await expect(compose({
    out: await temp(),
    log: () => {},
    call: async () => reply({})
  }, { ...options, revise: out })).rejects.toThrow('三轮')
})

it('补查无新资料时跳过重复拟纲，仍须核对核心缺口', async () => {
  const out = await temp()
  const dir = join(out, 'checkpoints')
  await mkdir(dir)
  const candidate = { title: '项目', summary: '介绍', repo }
  await save(dir, 'candidates.json', {
    candidates: [candidate],
    warnings: []
  })
  await save(dir, 'selection.json', { index: 0, angle: '安装' })
  await save(dir, 'catalog.json', {
    repo: 'example/project',
    files: ['GitHub Releases'],
    revision: 'HEAD'
  })
  await save(dir, 'sources.json', sources)
  for (const stage of ['research', 'research-gap']) {
    await save(dir, `${stage}.json`, {
      sources,
      questions: ['怎样安装'],
      selected: []
    })
  }
  await save(dir, 'outline.json', { ...plan, gap: '缺安装说明' })
  const call = vi.fn(async () => reply({
    genre: plan.genre,
    sections: [],
    sufficient: false,
    omit: [],
    gap: '未找到安装步骤'
  }))
  await expect(compose({
    out,
    call,
    log: () => {}
  }, { roundtable: false })).rejects.toThrow('未找到安装步骤')
  expect(call).toHaveBeenCalledTimes(1)
})

it('补查之后区分旁支和核心缺口，保留缩小后的依据与预算', async () => {
  const enough = {
    ...context,
    sources: [
      {
        ...sources[0]!,
        body: '根据原文说明文件处理流程。'.repeat(100)
      }
    ]
  }
  for (const sufficient of [true, false]) {
    const result = await outline(async () => reply({
      genre: '软件介绍',
      sections: [
        { ...plan.sections[0], words: 4000 }
      ],
      gap: '缺少默认值',
      sufficient,
      omit: ['默认值']
    }), enough, [], plan)
    expect(result.gap).toBe(sufficient ? '' : '缺少默认值')
    expect(result.omit).toEqual(['默认值'])
    expect(result.sections[0]!.words).toBe(2000)
  }
})

it('仅几百字的新项目介绍即便 AI 无意见也不会通过审核', async () => {
  const article = {
    title: '按简历查看结果',
    cover: ['岗位匹配', '按简历查看'] as [string, string],
    summary: '在侧边栏查看',
    body: '浏览器查看岗位。'.repeat(35),
    evidence: passages(sources).map(q => ({ ...q, claim: q.quote })),
    figure: null,
    changes: []
  }
  const result = await review(async () => reply({
    issues: [],
    resolved: [],
    note: '通过',
    coreGap: null
  }), article, sources, [], undefined, undefined, undefined, plan)
  expect(result.pass).toBe(false)
  expect(result.issues[0]).toMatchObject({
    severity: '阻断',
    reason: expect.stringContaining('明显低于')
  })
})

it('要求补查而未列问题的审核结果也会回到研究阶段', async () => {
  const article = {
    title: '看匹配结果',
    cover: ['查看', '结果'] as [string, string],
    summary: '在侧边栏查看',
    body: '查看结果。'.repeat(50),
    evidence: passages(sources).map(q => ({ ...q, claim: q.quote })),
    figure: null,
    changes: []
  }
  const next = async (query: string | null) => review(async () => reply({
    research: query,
    issues: [],
    resolved: [],
    note: '审核',
    coreGap: null
  }), article, sources, [])
  expect((await next('默认配置是什么')).pass).toBe(false)
  expect((await next('无')).pass).toBe(true)
  expect((await next(null)).pass).toBe(true)
})

it('按阶段读取偏好，八种模板都能加载且不接受任意路径', () => {
  expect(directions).toHaveLength(8)
  for (const t of directions)expect(guide(t.name)).toContain(t.summary)
  expect(guide('../README')).toBeUndefined()
  expect(preferences('select')).toContain('八种选题')
  expect(preferences('body')).toContain('告辞')
  expect(preferences('metadata')).toContain('封面文案')
  expect(preferences('review')).toContain('九种写法')
})
it('短来源剩余预算可让另一份材料保留完整代码块', () => {
  const code = `~~~sh\n${'abcdef'.repeat(10)}\n~~~`
  const selected = relevant([
    { ...sources[0]!, body: '短文' },
    { ...sources[0]!, id: 'S2', body: code }
  ], '示例', 90)
  expect(selected[1]?.body).toBe(code)
  expect(selected.reduce((n, s) => n + s.body.length, 0)).toBeLessThanOrEqual(90)
})
it('大仓库按模块选文件，后面的核心源码和测试也能入选', async () => {
  const tree = [
    ...Array.from({ length: 450 }, (_, i) => `docs/${i}.md`),
    'src/worker.ts',
    'test/worker.spec.ts'
  ].map(path => ({ size: 100, path, type: 'blob' }))
  vi.stubGlobal('fetch', async () => Response.json({
    sha: 'a'.repeat(40),
    tree
  }))
  const result = await catalog(repo, [], 'worker')
  expect(result.files).toHaveLength(350)
  expect(result.files).toContain('src/worker.ts')
  expect(result.files).toContain('test/worker.spec.ts')
})
