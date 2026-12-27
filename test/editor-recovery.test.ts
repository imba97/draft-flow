import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { review } from '../src/editor/article.ts'
import { compose, save } from '../src/editor/compose.ts'
import { outline } from '../src/editor/plan.ts'
import { read } from '../src/editor/session.ts'
import { passages } from '../src/editor/write.ts'
import { checked } from './article-fixture.ts'
import { api, context, plan, reply, repo, sources, temp } from './research-fixture.ts'

it('中断后续跑复用大纲、正文与审核，补查和修订共用三轮额度', async () => {
  const dir = await temp()
  const out = await temp()
  const body = '在侧边栏用指定文件查看结果。'.repeat(100)
  const metadata = {
    title: '在侧边栏看结果',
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
  }
  const article = {
    ...metadata,
    body,
    changes: [],
    figure: null,
    evidence: metadata.evidence.map((e, index) => ({
      claim: e.claim,
      ...passages(sources)[index]!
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
        coverage: checked(prompt),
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
  const result = await review(async ({ prompt }) => reply({
    coverage: checked(prompt),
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
  const next = async (query: string | null) => review(async ({ prompt }) => reply({
    coverage: checked(prompt),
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
