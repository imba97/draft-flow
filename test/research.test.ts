import { Buffer } from 'node:buffer'
import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import { expand } from '../src/collect/online.ts'
import { catalog, publicSources } from '../src/collect/research.ts'
import { blockingIssues, rules } from '../src/editor/article.ts'
import { relevant } from '../src/editor/context.ts'
import { directions, guide, preferences } from '../src/editor/guidance.ts'
import { measure, outline, research } from '../src/editor/plan.ts'
import { confirmed } from '../src/editor/review.ts'
import { describe, passages } from '../src/editor/write.ts'
import { diagram } from '../src/render/diagram.ts'
import { api, context, plan, reply, repo, sources } from './research-fixture.ts'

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
        {
          claim: '面板',
          quoteIds: ['S1-Q1']
        },
        {
          claim: '指定',
          quoteIds: ['S1-Q2']
        }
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
