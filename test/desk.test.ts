import { validateRoundtable } from '@ci-kit/roundtable'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { createDeskCaller } from '../src/editor/desk.ts'
import { ask } from '../src/editor/model.ts'

it('三席配置可由 ci-kit 加载', async () => {
  expect(await validateRoundtable({ configDir: '.ci-kit/roundtable/desk' })).toEqual({ ok: true })
})

it('银时先开场，另外两席听到原话后接话，四次发言前不催收尾', async () => {
  const prompts: string[] = []
  const caller = createDeskCaller(async (options) => {
    prompts.push(options.prompt)
    return {
      provider: 'mock',
      model: 'test',
      value: options.system === '银时'
        ? '这次委托能抵房租吗？'
        : '先看看委托再说！'
    }
  })
  const seats = ['银时', '新八', '神乐']
  const speak = (system: string) => caller({ system, prompt: '翻素材' })
  const opening = await Promise.all(seats.map(speak))
  expect(opening[0]?.value).toBe('这次委托能抵房租吗？')
  expect(prompts[0]).toBe('翻素材')
  expect(prompts[1]).toContain(opening[0]!.value)
  expect(prompts[2]).toContain(opening[0]!.value)
  for (const seat of seats) {
    for (let i = 2; i <= 4; i++) {
      const line = await speak(seat)
      expect(line.structured).toBeUndefined()
    }
    const last = await speak(seat)
    expect(last.structured?.speech).toBe(last.value)
  }
  expect(prompts.slice(3)).toEqual(Array.from({ length: 12 }).fill('翻素材'))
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
