import type { Client, News } from '../src/wechat/api.ts'
import { Buffer } from 'node:buffer'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reviewedHash, savedArticleSchema } from '../src/editor/article.ts'
import { save, sourceList } from '../src/editor/compose.ts'
import { createDraft, prepareDraft } from '../src/wechat/draft.ts'

const article = savedArticleSchema.parse({
  title: '测试面板',
  summary: '记录一次本地试用',
  cover: ['上报', '查看'],
  body: `${'这是一条示例日志。'.repeat(12)}\n\n[[figure]]\n\n` + '`<device-id>`',
  figure: {
    kind: 'flow',
    title: '本地试用',
    steps: [
      { label: '启动', detail: '打开面板' },
      { label: '查看', detail: '搜索日志' }
    ],
    sources: ['S1']
  },
  evidence: [
    { claim: '查看面板', source: 'S1', quote: '在本地打开面板' },
    { claim: '搜索日志', source: 'S1', quote: '输入关键词搜索日志' }
  ]
})
const sources = sourceList.parse([
  {
    id: 'S1',
    title: '笔记',
    body: '在本地打开面板，输入关键词搜索日志。',
    url: 'https://imba97.com/post/821'
  }
])
const hash = reviewedHash(article, sources, [])
const image = 'https://mmbiz.qpic.cn/mmbiz_png/demo/0'
let dir: string
let api: Client
let sent: News
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wx-draft-'))
  await mkdir(join(dir, 'images'))
  for (const name of ['cover', 'figure'])
    await writeFile(join(dir, `images/${name}.png`), Buffer.from(name))
  await save(dir, 'article.json', article)
  await save(dir, 'sources.json', sources)
  await save(dir, 'review.json', {
    reviews: [
      { pass: true, hash, issues: [] }
    ]
  })
  api = {
    find: vi.fn(async () => undefined),
    cover: vi.fn(async () => 'thumb-id'),
    figure: vi.fn(async () => image),
    add: vi.fn(async (news) => {
      sent = news
      return 'draft-id'
    }),
    read: vi.fn(async () => [sent])
  }
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

it('只上传一篇图文，封面、正文图、署名、原文地址分开传，回读成功后不记录媒体编号', async () => {
  await createDraft(api, await prepareDraft(dir), dir)
  expect(api.add).toHaveBeenCalledOnce()
  expect(api.read).toHaveBeenCalledWith('draft-id')
  expect(sent).toMatchObject({
    author: 'imba久期BOT',
    content_source_url: sources[0]!.url,
    thumb_media_id: 'thumb-id',
    digest: article.summary
  })
  expect(sent.content).toContain(image)
  expect(sent.content).toContain('&lt;device-id&gt;')
  expect(sent.content).not.toMatch(/images\/|\[\[figure\]\]|审核|imba久期BOT/)
  const receipt = JSON.parse(await readFile(join(dir, 'wechat.json'), 'utf8'))
  expect(receipt).toEqual({ title: article.title, status: 'verified' })
})

it('微信回读图片允许尺寸和属性变更', async () => {
  api.read = async () => [
    {
      ...sent,
      content: sent.content.replace('src="', 'data-src="').replace('/demo/0', '/demo/640?from=wx')
    }
  ]
  await createDraft(api, await prepareDraft(dir), dir)
  expect(await readFile(join(dir, 'wechat.json'), 'utf8')).toContain('verified')
})

it('回读图片路径指向其他素材时拦截', async () => {
  api.read = async () => [
    {
      ...sent,
      content: sent.content.replace('/demo/0', '/other/640')
    }
  ]
  await expect(createDraft(api, await prepareDraft(dir), dir)).rejects.toThrow('回读')
})

it('未审核或审核后修改过的稿件不能上传', async () => {
  await save(dir, 'article.json', { ...article, title: '另一篇' })
  await expect(prepareDraft(dir)).rejects.toThrow('不匹配')
  await save(dir, 'review.json', {
    reviews: [
      {
        pass: false,
        issues: ['待改']
      }
    ]
  })
  await expect(prepareDraft(dir)).rejects.toThrow('未通过审核')
})

it('同名草稿存在时连图片也不传', async () => {
  api.find = async () => 'existing'
  await expect(createDraft(api, await prepareDraft(dir), dir)).rejects.toThrow('同名')
  expect(api.cover).not.toHaveBeenCalled()
  expect(api.figure).not.toHaveBeenCalled()
  expect(api.add).not.toHaveBeenCalled()
})

it('写入超时后即使列表里暂时看不到，也不能再次新建', async () => {
  const draft = await prepareDraft(dir)
  vi.mocked(api.add).mockRejectedValueOnce(new Error('超时'))
  await expect(createDraft(api, draft, dir)).rejects.toThrow('超时')
  await expect(createDraft(api, draft, dir)).rejects.toThrow('可能已投递')
  expect(api.add).toHaveBeenCalledOnce()
  expect(api.cover).toHaveBeenCalledOnce()
})

it('回读时发现正文不一致，保留已创建标记', async () => {
  api.read = async () => [
    { ...sent, content: '内容变化' }
  ]
  await expect(createDraft(api, await prepareDraft(dir), dir)).rejects.toThrow('回读')
  expect(await readFile(join(dir, 'wechat.json'), 'utf8')).toContain('created')
})

it('投递兼容有建议的通过稿，未满三轮不能放过修订项，阻断项始终拒绝', async () => {
  async function check(round: number, severity: string) {
    const issues = [
      {
        number: 'R1-1',
        id: '图示范围',
        target: '图题',
        reason: '说明范围',
        fix: '限定本机',
        severity
      }
    ]
    await save(dir, 'review.json', {
      reviews: Array.from({ length: round }, (_, i) => ({
        round: i + 1,
        pass: i === round - 1,
        hash,
        coreGap: null,
        issues
      }))
    })
    return prepareDraft(dir)
  }
  await expect(check(1, '建议')).resolves.toBeDefined()
  await expect(check(2, '修订')).rejects.toThrow('未通过审核')
  await expect(check(3, '修订')).resolves.toBeDefined()
  await expect(check(3, '阻断')).rejects.toThrow('未通过审核')
  await expect(check(3, '未知等级')).rejects.toThrow('未通过审核')
})
