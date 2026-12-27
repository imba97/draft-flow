import type { TextCaller } from '@ci-kit/roundtable'
import { join } from 'node:path'
import { fileStore, readReport } from '@ci-kit/pipeline'
import { expect, it } from 'vitest'
import { compose, save } from '../src/editor/compose.ts'
import { InterruptedStep, runEditor } from '../src/editor/pipeline.ts'
import { journal } from '../src/editor/session.ts'
import { article, checked, sources, temp } from './article-fixture.ts'
import { reply } from './research-fixture.ts'

it('已发出的写稿请求中断后，普通续跑不会重发，确认标识只生效一次', async () => {
  const out = await temp()
  let calls = 0
  const body = '这一段讲手机日志。'.repeat(40)
  const model: TextCaller = async ({ onRequest }) => {
    calls++
    await onRequest?.({
      type: 'started',
      id: String(calls)
    })
    if (calls <= 2)
      throw new Error('网络中断')
    await onRequest?.({
      type: 'completed',
      id: String(calls),
      toolCalls: 0
    })
    return {
      ...reply({}),
      value: body
    }
  }
  const run = (retryStep?: string) => runEditor(out, { retryStep }, async ({ stage }) => {
    const { step, call } = await journal(out, model, () => {}, [], stage)
    return step('draft-body', async () => (await call({ prompt: '写稿' })).value)
  })
  const store = fileStore(join(out, 'pipeline'))
  const token = async (attempt: number) => {
    const report = await readReport(store, 'draft-flow', 'edition', attempt)
    const step = report?.events.find(e => e.path === 'compose/draft-body')
    expect(step?.status).toBe('blocked')
    expect(step?.recovery).toBeTruthy()
    return step!.recovery!
  }
  await expect(run()).rejects.toThrow(InterruptedStep)
  const first = await token(1)
  await expect(run()).rejects.toThrow(first)
  expect(calls).toBe(1)
  await expect(run(first)).rejects.toThrow(InterruptedStep)
  const second = await token(3)
  expect(second).not.toBe(first)
  await expect(run(first)).rejects.toThrow(second)
  expect(calls).toBe(2)
  expect(await run(second)).toBe(body)
  expect(await run()).toBe(body)
  expect(calls).toBe(3)
})

it('人工修订和审核共用一次流水线，保留未审稿并只恢复未完成的审核', async () => {
  const revise = await temp()
  const out = await temp()
  await save(revise, 'article.json', article)
  await save(revise, 'sources.json', sources)
  let edits = 0
  let audits = 0
  const call: TextCaller = async ({ prompt, schema }) => {
    if (!schema?.properties.coverage) {
      edits++
      return reply({ ...article })
    }
    if (++audits === 1)
      throw new Error('审核服务中断')
    return reply({
      coverage: checked(prompt),
      issues: [],
      resolved: [],
      coreGap: null,
      note: '核对完成'
    })
  }
  const run = (retryReview?: number) => compose({
    out,
    call,
    log: () => {}
  }, {
    revise,
    instruction: '核对标题',
    roundtable: false,
    retryReview
  })
  const failed = await run()
  expect(failed?.reviews.at(-1)).toMatchObject({ pass: false, hash: '' })
  expect(failed?.warnings.join('')).toContain('--retry-review 1')
  const report = await readReport(fileStore(join(out, 'pipeline')), 'draft-flow', 'edition', 1)
  expect(report?.events.map(e => e.path)).toEqual(['compose', 'compose/edit-1', 'compose/review-1'])
  expect(report?.status).toBe('blocked')
  expect((await run())?.reviews.at(-1)?.pass).toBe(false)
  expect(audits).toBe(1)
  expect((await run(1))?.reviews.at(-1)?.pass).toBe(true)
  expect(audits).toBe(2)
  expect(edits).toBe(1)
})
