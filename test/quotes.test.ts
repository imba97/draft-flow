import { expect, it } from 'vitest'
import { blockingIssues, rules } from '../src/editor/article.ts'
import { quoteBook } from '../src/editor/quotes.ts'
import { locate, reviseParts } from '../src/editor/revise.ts'
import { wordingIssues } from '../src/editor/wording.ts'
import { describe } from '../src/editor/write.ts'
import { article, sources } from './article-fixture.ts'
import { plan, reply } from './research-fixture.ts'

const claim = '使用本地模型时，推理请求不必发给第三方'
const sentence = 'A local endpoint running inference on your computer can process the selected job description and the supplied resume without forwarding either document to a third party.'
const input = [
  ...sources,
  {
    ...sources[0]!,
    id: 'S2',
    body: `Connection test.\r\n  ${sentence}\nSet a spending cap.\nThere is no backend service.`
  }
]

it('跨片段使用原文的偏移，完整保留空白，不受其他来源长度影响', () => {
  const { choice, quotes } = quoteBook(input)
  expect(quotes['S2-Q2']).toMatch(/^A local endpoint/)
  expect(quotes['S2-Q3']).toMatch(/third party\.$/)
  expect(choice.parse({
    claim,
    quoteIds: ['S2-Q2', 'S2-Q3']
  })).toEqual({ claim, source: 'S2', quote: sentence })
  expect(choice.parse({
    claim,
    quoteIds: ['S2-Q1', 'S2-Q2', 'S2-Q3']
  }).quote).toBe(`Connection test.\r\n  ${sentence}`)
  expect(quoteBook([input[1]!]).quotes['S2-Q5']).toBe('There is no backend service.')
})

it('选中半句时在同一行内恢复完整句子，不带入上一句或后续不相干的资料', () => {
  const prefix = 'This sentence describes the setup, the model and the connection test. '
  const { choice, quotes } = quoteBook([
    { id: 'S1', body: `${prefix}${sentence}\r\nUnrelated text.` }
  ])
  expect(quotes['S1-Q2']).toMatch(/^A local/)
  for (const id of ['S1-Q2', 'S1-Q3']) {
    const result = choice.parse({
      claim,
      quoteIds: [id]
    })
    expect(result.quote).toBe(sentence)
  }
})

it('拒绝跨来源、跳号、逆序、重复、未知 ID 和裸数字下标', () => {
  const { choice } = quoteBook(input)
  for (const quoteIds of [
    ['S1-Q1', 'S2-Q1'],
    ['S2-Q2', 'S2-Q4'],
    ['S2-Q3', 'S2-Q2'],
    ['S2-Q3', 'S2-Q3'],
    ['S2-Q6'],
    [2]
  ]) {
    expect(choice.safeParse({ claim, quoteIds }).success).toBe(false)
  }
  expect(choice.safeParse({ claim, index: 1 }).success).toBe(false)
})

it('编排与局部修订使用同一组编号，校验失败只修复指定依据，保存原文供历史稿复核', async () => {
  const task = { sources: input, angle: '本地处理', outline: plan }
  const { quotes } = quoteBook(input)
  const draft = await describe(async ({ prompt, schema }) => {
    expect(JSON.parse(prompt).quotes).toEqual(quotes)
    expect(schema?.properties.evidence?.items?.required).toEqual(['claim', 'quoteIds'])
    return reply({
      title: article.title,
      summary: article.summary,
      cover: article.cover,
      evidence: [
        {
          claim,
          quoteIds: ['S2-Q2']
        },
        {
          claim: '项目没有自有后端',
          quoteIds: ['S2-Q5']
        }
      ]
    })
  }, task, `${claim}。${'我用手机发出一条日志。'.repeat(16)}`)
  const assignment = {
    ...task,
    previous: draft,
    review: {
      round: 1,
      pass: false,
      hash: 'first',
      resolved: [],
      coreGap: null,
      note: '引文截断',
      changes: [],
      issues: [
        {
          number: 'R1-1',
          severity: '修订' as const,
          id: '缺少限定',
          target: 'evidence0',
          reason: '缺少后半句',
          fix: '补全引文'
        }
      ]
    }
  }
  let calls = 0
  const result = await reviseParts(async ({ prompt, schema }) => {
    const body = JSON.parse(prompt)
    expect((body.input ?? body).quotes).toEqual(quotes)
    expect(schema?.properties.evidence0?.required).toEqual(['claim', 'quoteIds'])
    const quoteIds = ++calls === 1
      ? ['S2-Q2', 'S2-Q4']
      : ['S2-Q2', 'S2-Q3']
    return reply({
      evidence0: { claim, quoteIds }
    })
  }, assignment, locate(assignment)!)
  await expect(reviseParts(async () => reply({
    evidence0: {
      claim: '项目没有自有后端',
      quoteIds: ['S2-Q5']
    }
  }), assignment, locate(assignment)!)).rejects.toThrow('evidence0.claim')
  expect(calls).toBe(2)
  expect(result.evidence[0]).toEqual({ claim, source: 'S2', quote: sentence })
  expect(result.evidence[1]).toEqual(draft.evidence[1])
  expect(result.body).toBe(draft.body)
  expect(blockingIssues(result, input)).toEqual([])
})

it('一条引文跳号时仅重选这条，其余编号和图文顺序不变', async () => {
  const incorrect = {
    claim,
    quoteIds: ['S2-Q2', 'S2-Q4']
  }
  const first = {
    claim: '本地启动',
    quoteIds: ['S1-Q1']
  }
  const last = {
    claim: '项目没有自有后端',
    quoteIds: ['S2-Q5']
  }
  let calls = 0
  const draft = await describe(async ({ schema, prompt }) => {
    if (++calls === 1) {
      return reply({
        title: article.title,
        summary: article.summary,
        cover: article.cover,
        evidence: [first, incorrect, last]
      })
    }
    expect(Object.keys(schema!.properties)).toEqual(['evidence'])
    expect(schema!.properties.evidence).toMatchObject({ minItems: 1, maxItems: 1 })
    expect(JSON.parse(prompt).invalidEvidence).toEqual([incorrect])
    return reply({
      evidence: [
        {
          claim,
          quoteIds: ['S2-Q2', 'S2-Q3']
        }
      ]
    })
  }, { sources: input, angle: '本地处理', outline: plan }, article.body.replace('[[figure]]', ''))
  expect(calls).toBe(2)
  expect(draft.evidence.map(e => e.claim)).toEqual([first.claim, claim, last.claim])
  expect(draft.evidence[1]!.quote).toBe(sentence)
})

it('初稿和审核共用第一人称及例子约束，拦截代写口吻', () => {
  for (const stage of ['write', 'review'] as const) {
    expect(rules(stage)).toContain('沿用第一人称')
    expect(rules(stage)).toContain('具体输入')
  }
  for (const body of ['原文里把它叫作最佳打招呼语', '这里有个刻意保留的边界']) {
    expect(wordingIssues({ ...article, body }, []).join()).toContain('正文去掉套话')
  }
})
