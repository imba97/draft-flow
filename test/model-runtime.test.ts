import { afterEach, expect, it, vi } from 'vitest'
import { ask, createModel } from '../src/editor/model.ts'
import { selectionSchema } from '../src/editor/select.ts'
import { meter } from '../src/editor/session.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function mockModel() {
  vi.stubEnv('AI_TEXT_PROVIDER', 'minimax-cn')
  vi.stubEnv('AI_TEXT_MODEL', 'MiniMax-M4')
  vi.stubEnv('AI_API_KEY', 'test-only')
  const usage = {
    calls: 0,
    failedCalls: 0,
    inputTokens: 0,
    outputTokens: 0
  }
  const call = meter(createModel(), usage)
  return { call, usage }
}

it('通过正式 SDK 走 MiniMax 国内站具名工具，统计有效输出和修复前的消耗', async () => {
  const { call, usage } = mockModel()
  const selected = { index: 0, angle: '选题', reason: '资料完整' }
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(String(url)).toBe('https://api.minimax.cn/v1/chat/completions')
    const body = JSON.parse(String(init.body))
    expect(body.model).toBe('MiniMax-M4')
    expect(body.tool_choice).toMatchObject({
      function: { name: 'submit_reply' }
    })
    const result = fetch.mock.calls.length === 1
      ? { ...selected, index: 5 }
      : selected
    return Response.json({
      model: body.model,
      choices: [
        {
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'submit_reply',
                  arguments: JSON.stringify(result)
                }
              }
            ]
          }
        }
      ],
      usage: { prompt_tokens: 11, completion_tokens: 5, total_tokens: 16 }
    })
  })
  vi.stubGlobal('fetch', fetch)
  expect(await ask(call, '选题', {}, selectionSchema(1))).toEqual(selected)
  expect(usage).toMatchObject({ calls: 2, inputTokens: 22, outputTokens: 10 })
})

it('模型网络错误不在 SDK 层重试，也不暴露响应内容', async () => {
  const { call, usage } = mockModel()
  const fetch = vi.fn(async () => new Response('secret', { status: 503 }))
  vi.stubGlobal('fetch', fetch)
  await expect(ask(call, '选题', {}, selectionSchema(1))).rejects.toThrow(/^文本模型调用失败（server）$/)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(usage).toMatchObject({ calls: 1, failedCalls: 1 })
})
