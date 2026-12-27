import { expect, it } from 'vitest'
import { review } from '../src/editor/article.ts'
import { diagramSchema, separateImages } from '../src/editor/illustrations.ts'
import { outline } from '../src/editor/plan.ts'
import { assess } from '../src/editor/review.ts'
import { locate, reviseParts } from '../src/editor/revise.ts'
import { describe, writeBody } from '../src/editor/write.ts'
import { article, checked } from './article-fixture.ts'
import { context, plan, reply, sources } from './research-fixture.ts'

const task = { ...context, outline: plan }
const good = {
  issues: [],
  note: '已核对',
  resolved: [],
  coreGap: null
}
const issue = {
  id: '打开即运行',
  target: 'summary',
  severity: '修订' as const,
  reason: '遗漏触发条件',
  fix: '说清楚点击后才执行'
}

it('只补独立图位的空行，嵌套、行内、围栏和字符图保持原样', () => {
  const body = '操作\n[[photo:P1]]\n结果\n[[figure]]\n细节'
  expect(separateImages(body)).toBe(body.split('\n').join('\n\n'))
  for (const raw of [
    '~~~\n代码\n[[figure]]\n~~~',
    '> 文字\n> [[figure]]',
    '- 列表\n  [[figure]]\n  说明',
    '文字[[figure]]',
    '`示例\n[[figure]]\n结束`',
    '[[figure]]\n输入 → 输出'
  ]) {
    expect(separateImages(raw)).toBe(raw)
  }
})

it('技术图仅可引用本次来源，修复时不重新编排标题、封面和引文', async () => {
  const figure = article.figure!
  expect(diagramSchema(sources).safeParse({ ...figure, kind: 'branch' }).success).toBe(false)
  let calls = 0
  const draft = await describe(async ({ schema, prompt }) => {
    if (++calls === 1) {
      return reply({
        title: article.title,
        summary: article.summary,
        cover: article.cover,
        evidence: [
          {
            claim: '查看结果',
            quoteIds: ['S1-Q1']
          },
          {
            claim: '读取文件',
            quoteIds: ['S1-Q2']
          }
        ],
        figures: [
          {
            ...figure,
            sources: ['S99']
          }
        ]
      })
    }
    expect(Object.keys(schema!.properties)).toEqual(['figures'])
    expect(JSON.parse(prompt).locked.title).toBe(article.title)
    return reply({
      figures: [figure]
    })
  }, task, article.body)
  expect(calls).toBe(2)
  expect(draft.title).toBe(article.title)
  expect(draft.evidence[0]?.quote).toBe('浏览器侧边栏里查看结果。')
  expect(draft.figure).toEqual(figure)
})

it('仅修复审核的遗漏字段，不能篡改已经锁定的意见', async () => {
  let calls = 0
  let requested: string[] = []
  const run = review(async ({ schema, prompt }) => {
    if (++calls === 1) {
      return reply({
        ...good,
        coverage: {},
        issues: [issue]
      })
    }
    requested = Object.keys(schema!.properties)
    return reply({
      coverage: checked(JSON.stringify(JSON.parse(prompt).input)),
      issues: []
    })
  }, article, sources, [])
  await expect(run).rejects.toThrow('未完成全部送审块的核对')
  expect(requested).toEqual(['coverage'])
  expect(calls).toBe(2)
})

it('同一句套话出现多次时逐段指定修订，不改动代码示例和图位', async () => {
  const previous = { ...article, body: `${article.body}\n\n牢记以下几点\n\n牢记以下几点\n\n~~~txt\n牢记以下几点\n~~~` }
  const report = await review(async ({ prompt }) => reply({
    ...good,
    coverage: checked(prompt)
  }), previous, [
    {
      ...sources[0]!,
      body: article.evidence.map(e => e.quote).join('。')
    }
  ], [])
  expect(report.issues.map(i => i.target)).toEqual(['paragraph3', 'paragraph4'])
  const job = { ...task, previous, review: report }
  const revised = await reviseParts(async ({ schema }) => {
    expect(Object.keys(schema!.properties)).toEqual(['paragraph3', 'paragraph4'])
    return reply({ paragraph3: '', paragraph4: '手机和电脑连接同一个网络。' })
  }, job, locate(job)!)
  expect(revised.body).toContain(article.body)
  expect(revised.body.match(/牢记以下几点/g)).toHaveLength(1)
  expect(revised.figure).toEqual(previous.figure)
})

it('同一问题换 ID 后保留编号和更高严重度，其他位置独立修订', () => {
  const prior = assess({
    ...good,
    issues: [issue]
  }, undefined, [], '1', [])
  const next = assess({
    ...good,
    issues: [
      { ...issue, id: '操作缺失', severity: '阻断' },
      { ...issue, target: 'paragraph2' }
    ]
  }, prior, [], '2', [])
  expect(next.issues).toHaveLength(2)
  expect(next.issues[0]).toMatchObject({ id: issue.id, number: 'R1-1', severity: '阻断' })
  expect(next.issues[1]?.target).toBe('paragraph2')
})

it('大纲传递具体示例和省略项，素材圆桌不再作为正文指令', async () => {
  const example = { input: '输入文件名 data.txt', result: '侧边栏显示其中的文字' }
  const omit = ['其他文件类型']
  const discussion = [
    { name: '读者', content: '能不能再介绍一个平台？' }
  ]
  const selected = await outline(async () => reply({
    genre: plan.genre,
    gap: '',
    sections: plan.sections,
    example,
    omit
  }), {
    ...context,
    sources: [
      {
        ...sources[0]!,
        body: sources[0]!.body.repeat(40)
      }
    ],
    discussion
  }, [])
  expect(selected.gap).toBe('')
  const body = await writeBody(async ({ prompt }) => {
    const input = JSON.parse(prompt)
    expect(input.outline).toMatchObject({ example, omit })
    expect(input.discussion).toBeUndefined()
    expect(input.sources[0].body).toBe(sources[0]!.body)
    return {
      value: '侧边栏里显示文字。'.repeat(145),
      model: 'mock',
      provider: 'mock'
    }
  }, { ...task, discussion, outline: selected })
  expect(body).toContain('侧边栏')
})

it('审核遗漏覆盖信息时只补交覆盖表，已发现的阻断项仍生效', async () => {
  let attempts = 0
  const report = await review(async ({ prompt }) => {
    if (!attempts++) {
      return reply({
        ...good,
        issues: [
          { ...issue, severity: '阻断' }
        ],
        coverage: {}
      })
    }
    const { input } = JSON.parse(prompt)
    return reply({
      coverage: checked(JSON.stringify(input))
    })
  }, article, [
    {
      ...sources[0]!,
      body: article.evidence.map(e => e.quote).join('。')
    }
  ], [])
  expect(report.issues).toMatchObject([
    { id: issue.id, target: issue.target, severity: '阻断' }
  ])
  expect(report.pass).toBe(false)
  expect(report.coverage!.unchecked).toEqual([])
  expect(attempts).toBe(2)
})

it('篇幅不足时第二次写作保留上一稿作为上下文', async () => {
  const short = '点击按钮，打开侧边栏。'.repeat(18)
  const longer = short + '这里显示的是本次选择的职位。'.repeat(80)
  let calls = 0
  const result = await writeBody(async ({ prompt }) => {
    if (++calls > 1) {
      expect(JSON.parse(prompt)).toMatchObject({
        previousAttempt: short,
        feedback: expect.stringContaining('明显低于')
      })
    }
    return {
      value: calls > 1
        ? longer
        : short,
      model: 'mock',
      provider: 'mock'
    }
  }, task)
  expect(result).toBe(longer)
})
