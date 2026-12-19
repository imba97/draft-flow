import { validateRoundtable } from '@ci-kit/roundtable'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { ask } from '../src/editor/model.ts'

it('三席配置可由 ci-kit 加载', async () => {
  expect(await validateRoundtable({ configDir: '.ci-kit/roundtable/desk' })).toEqual({ ok: true })
})

it('结构不符时至多修复一次，拒绝不可解析的输出', async () => {
  let calls = 0
  const request = ask(async () => {
    calls++
    return { value: '{}', provider: 'mock', model: 'test' }
  }, '编辑', {}, z.object({
    title: z.string()
  }))
  await expect(request).rejects.toThrow(/title/)
  expect(calls).toBe(2)
})
