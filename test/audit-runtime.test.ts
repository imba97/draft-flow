import type { TextCaller } from '@ci-kit/roundtable'
import { join } from 'node:path'
import { fileStore, readReport } from '@ci-kit/pipeline'
import { expect, it } from 'vitest'
import { InterruptedStep, runEditor } from '../src/editor/pipeline.ts'
import { prepareScope } from '../src/editor/scope.ts'
import { article, checked, sources, temp } from './article-fixture.ts'
import { reply } from './research-fixture.ts'

it('批次中断后不自动重发，显式确认只重试本轮中断的批次，保留已返回的意见', async () => {
  const out = await temp()
  const draft = {
    ...article,
    body: article.body + Array.from({ length: 19 }, (_, i) => `\n\n段落 ${i}`).join('')
  }
  const scope = prepareScope(draft, sources, [])
  const seen: string[][] = []
  const call: TextCaller = async ({ prompt, onRequest }) => {
    const coverage = checked(prompt)
    const ids = Object.keys(coverage)
    seen.push(ids)
    const id = `request-${seen.length}`
    await onRequest?.({ type: 'started', id })
    if (!ids.includes('title') && seen.length <= 2)
      throw new Error('连接中断')
    await onRequest?.({
      type: 'completed',
      id,
      input: 11,
      output: 5,
      toolCalls: 1
    })
    return reply({
      coverage,
      issues: ids.includes('title')
        ? [
            {
              target: 'title',
              id: '标题',
              severity: '修订',
              reason: '缺设备',
              fix: '说明手机'
            }
          ]
        : [],
      resolved: [],
      note: '已查看',
      coreGap: null
    })
  }
  const run = (retryReview?: number, rules = '核对') => runEditor(out, { retryReview }, ({ execution }) =>
    scope.audit(call, rules, { sources }, execution))
  await expect(run()).rejects.toThrow(InterruptedStep)
  const store = fileStore(join(out, 'pipeline'))
  expect(await readReport(store, 'draft-flow', 'edition', 1)).toMatchObject({
    status: 'blocked',
    usage: {
      requests: 2,
      input: 11,
      output: 5,
      unknown: true
    }
  })
  await expect(run()).rejects.toThrow(InterruptedStep)
  await expect(run(2)).rejects.toThrow(InterruptedStep)
  await expect(run(1, '不同规则')).rejects.toThrow(InterruptedStep)
  expect(seen).toHaveLength(2)
  const result = await run(1)
  expect(result.issues.map(i => i.id)).toEqual(['标题'])
  expect(Object.keys(result.coverage)).toEqual(scope.record.requested)
  expect(await run()).toEqual(result)
  expect(seen).toHaveLength(3)
  expect(seen[2]).toEqual(seen.find(ids => !ids.includes('title')))
  expect(await readReport(store, 'draft-flow', 'edition', 5)).toMatchObject({
    status: 'done',
    usage: { requests: 1, input: 11, output: 5 }
  })
})
