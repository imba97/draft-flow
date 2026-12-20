import type { JsonSchema } from '@ci-kit/ai'
import { expect, it } from 'vitest'
import { articleSchema, rules } from '../src/editor/article.ts'
import { selectionSchema } from '../src/editor/compose.ts'
import { ask } from '../src/editor/model.ts'
import { reviewSchema } from '../src/editor/review.ts'

const decision = { index: 0, angle: '工具的来由', reason: '有原文' }

function reply(structured?: Record<string, unknown>, value = '') {
  return {
    structured,
    value,
    provider: 'mock',
    model: 'mock'
  }
}

it('选题只读取工具实参，候选范围随列表长度变化', async () => {
  const selected = await ask(async ({ schema, system, prompt }) => {
    expect(schema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: {
        index: { type: 'integer', minimum: -1, maximum: 2 }
      },
      required: ['index', 'angle', 'reason']
    })
    expect(system).not.toContain('JSON')
    expect(prompt).toBe('{}')
    return reply(decision, '无关的普通文本')
  }, rules('select'), {}, selectionSchema(3))
  expect(selected).toEqual(decision)
})

it('模型只在普通文本里返回正确的 JSON 也不能通过', async () => {
  let calls = 0
  const result = ask(async () => {
    calls++
    return reply(undefined, JSON.stringify(decision))
  }, rules('select'), {}, selectionSchema(1))
  await expect(result).rejects.toThrow(/结构化工具调用/)
  expect(calls).toBe(2)
})

it('zod 拒绝超出候选范围的参数，第二次仍使用同一工具约束', async () => {
  const schemas: (JsonSchema | undefined)[] = []
  const selected = await ask(async ({ schema, prompt }) => {
    if (schemas.length) {
      expect(JSON.parse(prompt).validation).toMatchObject([
        {
          path: ['index'],
          code: 'too_big'
        }
      ])
    }
    schemas.push(schema)
    return reply({
      ...decision,
      index: schemas.length === 1
        ? 2
        : 0
    })
  }, rules('select'), {}, selectionSchema(1))
  expect(schemas).toHaveLength(2)
  expect(schemas[0]).toBeDefined()
  expect(schemas[1]).toEqual(schemas[0])
  expect(selected).toEqual(decision)
})

it('写稿工具约束封面、图、证据和可选彩蛋', async () => {
  let sent: JsonSchema | undefined
  const request = ask(async ({ schema }) => {
    sent = schema
    return reply({ title: '缺正文' })
  }, rules('write'), {}, articleSchema)
  await expect(request).rejects.toThrow(/body/)
  expect(sent?.properties.title).toMatchObject({ maxLength: 32 })
  expect(sent?.properties.cover).toMatchObject({
    type: 'array',
    minItems: 2,
    maxItems: 2,
    items: { type: 'string', maxLength: 12 }
  })
  expect(sent?.properties.figure?.anyOf).toContainEqual({ type: 'null' })
  expect(sent?.properties.coverFeature).toMatchObject({ type: 'string', maxLength: 10 })
  expect(sent?.required).not.toContain('coverFeature')
  expect(sent?.properties.evidence?.items?.required).toEqual(['claim', 'source', 'quote'])
  expect(sent?.properties.evidence?.items?.properties?.quote).toMatchObject({
    minLength: 6,
    maxLength: 120,
    description: expect.stringContaining('6 到 120')
  })
  expect(sent?.required).not.toContain('aside')
  expect(sent?.properties.aside?.items?.type).toBe('integer')
})

it('审核中的可空字段转换为 ci-kit 支持的 anyOf', async () => {
  const report = await ask(async ({ schema }) => {
    for (const key of ['coreGap', 'coverFeatureSource']) {
      expect(schema?.properties[key]?.type).toBeUndefined()
      expect(schema?.properties[key]?.anyOf).toMatchObject([
        { type: 'string' },
        { type: 'null' }
      ])
    }
    return reply({
      issues: [],
      resolved: [],
      coreGap: '无',
      coverFeatureSource: 'S1',
      note: '已核对'
    })
  }, rules('review'), {}, reviewSchema)
  expect(report.coreGap).toBeNull()
  expect(report.coverFeatureSource).toBe('S1')
})

it('审核工具拒绝未知属性，普通调用失败不重试', async () => {
  const request = ask(async () => reply({
    issues: [],
    resolved: [],
    coreGap: null,
    note: '有来源',
    extra: true
  }), rules('review'), {}, reviewSchema)
  await expect(request).rejects.toThrow()
  let calls = 0
  const failed = ask(async () => {
    calls++
    throw new Error('连接不可用')
  }, rules('review'), {}, reviewSchema)
  await expect(failed).rejects.toThrow('连接不可用')
  expect(calls).toBe(1)
})
