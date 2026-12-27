import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { validateRoundtable } from '@ci-kit/roundtable'
import { expect, it } from 'vitest'
import { discuss } from '../src/editor/desk.ts'
import { temp } from './research-fixture.ts'

it('三席配置可由 ci-kit 加载', async () => {
  expect(await validateRoundtable({ configDir: 'content-hub/roundtable/desk' })).toEqual({ ok: true })
})

it('银时先开场，另外两席听到原话后接话，完成四次发言才提供收尾工具', async () => {
  const out = await temp()
  const opening = '这次委托能抵房租吗？'
  const turns = new Map<string, boolean[]>()
  const prompts: string[] = []
  const run = () => discuss('material', '翻素材', out, async (options) => {
    const who = options.system!
    const tools = turns.get(who) ?? []
    if (!tools.length)
      prompts.push(options.prompt)
    tools.push(Boolean(options.terminalTool))
    turns.set(who, tools)
    return {
      provider: 'mock',
      model: 'test',
      value: turns.size === 1 && tools.length === 1
        ? opening
        : '先看看委托再说！'
    }
  })
  const result = await run()
  expect(result.lines[0]).toMatchObject({ name: '坂田银时', content: opening })
  expect(prompts).toHaveLength(3)
  expect(prompts[0]).not.toContain(opening)
  expect(prompts[1]).toContain(opening)
  expect(prompts[2]).toContain(opening)
  expect(result.lines).toHaveLength(15)
  expect(await readFile(join(out, 'material.md'), 'utf8')).toContain(opening)
  expect(await run()).toEqual(result)
  for (const tools of turns.values())
    expect(tools).toEqual([false, false, false, false, true])
})
