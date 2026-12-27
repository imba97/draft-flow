import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { catalog, supplement } from '../src/collect/research.ts'
import { compose, save } from '../src/editor/compose.ts'
import { research } from '../src/editor/plan.ts'
import { read } from '../src/editor/session.ts'
import { api, context, plan, reply, repo, sources, temp } from './research-fixture.ts'

const sha = 'e'.repeat(40)
function limited() {
  return new Response('sensitive response', {
    status: 403,
    headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' }
  })
}

it('仓库目录和发布记录分别标明限流及重置时间，保留已有资料', async () => {
  const fetch = vi.fn(async () => limited())
  vi.stubGlobal('fetch', fetch)
  const warnings: string[] = []
  const files = await catalog(repo, warnings)
  expect(files).toEqual({
    repo: 'example/project',
    revision: 'HEAD',
    files: ['GitHub Releases']
  })
  const result = await research(async () => reply({
    questions: ['有发布包吗'],
    indices: [0]
  }), context, files, warnings)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(result.sources).toEqual(sources)
  expect(warnings).toHaveLength(2)
  for (const message of warnings) {
    expect(message).toContain('HTTP 403，请求频率受限')
    expect(message).toContain('2027-01-15T08:00:00.000Z')
    expect(message).not.toContain('sensitive')
  }
})

it('区分目录数据损坏与无发布记录，异常正文不会写进诊断', async () => {
  const warnings: string[] = []
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ sha, tree: null }))
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(new Response('not-json private payload')))
  const files = await catalog(repo, warnings)
  expect(files.revision).toBe('HEAD')
  expect(warnings[0]).toContain('缺少有效的提交号或目录树')
  await expect(supplement(files, 0)).rejects.toThrow('尚无公开发布记录')
  await catalog(repo, warnings)
  expect(warnings[1]).toContain('JSON 格式无效')
  expect(warnings.join('')).not.toContain('private')
})

it('文件 API 无正文时回退到同一提交的原文，双重失败保留两种原因', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ encoding: 'none' }))
    .mockResolvedValueOnce(new Response('原文'))
    .mockResolvedValueOnce(limited())
    .mockRejectedValue(new DOMException('unsafe text', 'TimeoutError'))
  vi.stubGlobal('fetch', fetch)
  const files = {
    repo: 'example/project',
    revision: sha,
    files: ['docs/install.md']
  }
  expect((await supplement(files, 0)).body).toBe('原文')
  expect(fetch.mock.calls[1]![0]).toBe(`https://raw.githubusercontent.com/example/project/${sha}/docs/install.md`)
  await expect(supplement(files, 0)).rejects.toThrow(/API HTTP 403.*原文 请求超时或取消/)
})

it('补查时重新获取缺失目录，复用新提交与已完成的补查，不重复请求', async () => {
  const out = await temp()
  const dir = join(out, 'checkpoints')
  await mkdir(dir)
  await save(dir, 'candidates.json', {
    candidates: [
      { title: '项目', summary: '介绍', repo }
    ],
    warnings: []
  })
  await save(dir, 'selection.json', { index: 0, angle: '安装' })
  await save(dir, 'sources.json', sources)
  await save(dir, 'catalog.json', {
    repo: 'example/project',
    revision: 'HEAD',
    files: ['GitHub Releases']
  })
  await save(dir, 'research.json', {
    questions: ['安装'],
    selected: [],
    sources
  })
  await save(dir, 'outline.json', { ...plan, gap: '缺少安装说明' })
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({
      sha,
      tree: [
        { path: 'docs/install.md', type: 'blob', size: 120 }
      ]
    }))
    .mockResolvedValueOnce(api('请在侧边栏设置'))
  vi.stubGlobal('fetch', fetch)
  let calls = 0
  const run = () => compose({
    out,
    log: () => {},
    call: async ({ schema, prompt }) => {
      if (schema?.properties.questions) {
        expect(JSON.parse(prompt).files).toContainEqual({ index: 1, file: 'docs/install.md' })
        calls++
        return reply({
          questions: ['核对安装说明'],
          indices: [1]
        })
      }
      throw new Error('停止在重新拟纲前')
    }
  }, { roundtable: false })
  await expect(run()).rejects.toThrow('停止在重新拟纲前')
  await expect(run()).rejects.toThrow('停止在重新拟纲前')
  expect(calls).toBe(1)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(await read(out, 'catalog.json')).toMatchObject({ revision: sha })
  expect((await read(out, 'sources.json'))[1].url).toContain(`/blob/${sha}/docs/install.md`)
})
