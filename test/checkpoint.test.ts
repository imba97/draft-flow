import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { checkpoint, InvalidCheckpoint, loadCheckpoint } from '../src/editor/checkpoint.ts'
import { journal, read, save } from '../src/editor/session.ts'

it('续跑复用已验证结果，损坏或版本过期时停止且不重复调用模型', async () => {
  const out = await mkdtemp(join(tmpdir(), 'draft-flow-resume-'))
  try {
    const { step } = await journal(out, vi.fn(), vi.fn(), [])
    const body = '有效的正文内容。'.repeat(30)
    const run = vi.fn(async () => body)
    await step('draft-body', run)
    expect(await step('draft-body', run)).toEqual(body)
    const dir = join(out, 'checkpoints')
    const name = 'draft-body.json'
    const item = await read(dir, name)
    expect(item.schemaVersion).toBe(1)
    for (const change of [
      { schemaVersion: 2 },
      { stage: 'edit-2-body' },
      { value: `${body}改写` }
    ]) {
      await save(dir, name, {
        ...item,
        ...change
      })
      await expect(step('draft-body', run)).rejects.toThrow(InvalidCheckpoint)
    }
    await writeFile(join(dir, name), '{')
    await expect(step('draft-body', run)).rejects.toThrow('draft-body')
    expect(run).toHaveBeenCalledTimes(1)
  }
  finally { await rm(out, { force: true, recursive: true }) }
})

it('旧检查点同样校验结构，圆桌场次不能混用', () => {
  const prior = { index: 0, angle: '原角度' }
  expect(loadCheckpoint('selection', prior)).toEqual(prior)
  expect(() => loadCheckpoint('selection', { ...prior, index: -2 })).toThrow(InvalidCheckpoint)
  expect(() => checkpoint('meeting-article', {
    stage: 'material',
    title: '素材',
    status: 'ok',
    lines: []
  })).toThrow(InvalidCheckpoint)
  expect(() => checkpoint('review-2', { pass: true })).toThrow(InvalidCheckpoint)
})
