import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { blockingIssues, review, reviewedHash } from '../src/editor/article.ts'
import { compose, save } from '../src/editor/compose.ts'
import { article, checked, sources, temp } from './article-fixture.ts'

const finding = {
  id: '把建议写成亲历',
  severity: '阻断',
  target: 'paragraph0',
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
            coverage: checked(prompt),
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
      { ...finding, id: '无依据的个人经历', target: 'paragraph0' },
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
    target: 'diagram0',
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
  const result = await review(async ({ prompt }) => ({
    value: '',
    provider: 'mock',
    model: 'test',
    structured: {
      coverage: checked(prompt),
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
          coverage: checked(prompt),
          issues: source === null
            ? [
                { ...finding, target: 'coverFeature' }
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
        coverage: checked(prompt),
        issues: [
          {
            ...finding,
            id: check.id,
            target: 'title',
            reason: '超出标题长度'
          },
          {
            ...finding,
            id: '标题过长',
            target: 'title',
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
