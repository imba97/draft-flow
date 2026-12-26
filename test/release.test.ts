import type { Book } from '../src/automation/data.ts'
import type { Edition } from '../src/editor/compose.ts'
import { describe, expect, it, vi } from 'vitest'
import { publish } from '../src/automation/publish.ts'
import { creationNotes, findRelease, releaseRecord } from '../src/automation/release.ts'

const pending = {
  article: {
    id: 'DF-017',
    topicId: 'TP-008',
    draftedAt: '2026-10-01',
    project: 'demo',
    title: '让工具代填文章信息',
    angle: '站内引用如何少写几行',
    sources: [
      'a'.repeat(64)
    ]
  },
  sha: 'f'.repeat(40),
  run: '12345',
  signature: 'private-signature'
}
const book: Book = {
  topics: [],
  state: {
    lastRun: pending.run,
    written: [
      {
        id: pending.article.id,
        run: pending.run,
        releaseRun: pending.run,
        sources: pending.article.sources
      }
    ],
    failures: 0,
    paused: false
  }
}
const edition: Edition = {
  article: {
    title: pending.article.title,
    body: '这段话来自稿件且不得整段复述到公开的成稿讨论记录里。'.repeat(5),
    cover: ['封面', '用法'],
    author: '作者',
    summary: '通过编号读取标题',
    changes: ['私下修改意见'],
    figure: null,
    evidence: [
      { source: 'S1', quote: '不公开证据原句', claim: '可展示' }
    ]
  },
  sources: [
    {
      id: 'S1',
      title: '示例文档',
      url: 'https://github.com/example/demo',
      body: '原始资料'
    },
    {
      id: 'S2',
      title: '未选用',
      url: 'https://imba97.com/post/11',
      body: '候选'
    },
    {
      id: 'S3',
      title: '内部路径',
      url: 'https://github.com/example/demo/blob/main/lib.ts',
      body: '内部说明'
    }
  ],
  meetings: [
    {
      stage: 'material',
      title: '素材',
      status: 'passed',
      lines: [
        { name: '小甲', content: '只记一个编号？' },
        { name: '小乙', content: '省下了标题。' }
      ]
    },
    {
      stage: 'article',
      title: '文章',
      status: 'passed',
      lines: [
        { name: '小甲', content: '链接还能直接用吗？' },
        { name: '小乙', content: 'github_pat_invalid' },
        { name: '小丙', content: '![注入](https://example.com)' },
        { name: '小丁', content: '开头写道，这段话来自稿件且不得整段复述到公开的成稿讨论记录里。' }
      ]
    }
  ],
  warnings: ['内部日志'],
  reviews: [
    {
      round: 1,
      hash: 'private',
      pass: true,
      coreGap: null,
      changes: [],
      resolved: [],
      issues: [],
      note: '审核原话'
    }
  ],
  metrics: {
    calls: 20,
    inputTokens: 12000,
    outputTokens: 2500,
    elapsedMs: 128900
  }
}
const options = { model: 'MiniMax-M4', reason: '经常需要补标题', roundtable: true }
const receipt = releaseRecord(book, pending, creationNotes(edition, options))

it('每篇对应独立标签，只列公开的创作信息和两场圆桌', () => {
  expect(receipt.tag_name).toBe('article-2026-10-01-df-017')
  expect(receipt.target_commitish).toBe(pending.sha)
  expect(receipt.name).toBe('2026-10-01 《让工具代填文章信息》')
  expect(receipt.body).toMatch(/素材吐槽[\s\S]*小甲[\s\S]*小乙[\s\S]*成稿吐槽[\s\S]*链接还能直接用吗/)
  expect(receipt.body).toContain('https://github.com/example/demo')
  expect(receipt.body).toContain('MiniMax-M4')
  expect(receipt.body).toContain('12000')
  expect(receipt.body).toContain('TP-008.md')
  const revised = {
    ...edition,
    article: { ...edition.article, body: '已修改' }
  }
  expect(creationNotes(revised, { ...options, draft: edition.article.body })).not.toContain('整段复述')
  expect(receipt.body).not.toMatch(/未选用|内部|审核原话|证据原句|私下|整段复述|private|github_pat_|example\.com|media_id/)
})
it('未审核、未核实入稿、台账冲突或投递状态不明时不归档', () => {
  expect(() => creationNotes({ ...edition, reviews: [] }, options)).toThrow()
  expect(() => releaseRecord({
    ...book,
    state: { ...book.state, written: [] }
  }, pending)).toThrow()
  expect(() => releaseRecord({
    ...book,
    state: { ...book.state, pending }
  }, pending)).toThrow()
  expect(() => releaseRecord(book, { ...pending, run: '123' })).toThrow()
})
it('关闭圆桌、缺少讨论和跨任务补记时说明缺失情况', () => {
  expect(creationNotes(edition, { ...options, roundtable: false })).not.toContain('小甲')
  expect(creationNotes({ ...edition, meetings: [] }, options)).toContain('没有可展示的发言')
  expect(releaseRecord(book, pending).body).toContain('补记台账')
})

function api() {
  let existing: typeof receipt | undefined
  let sha: string | undefined
  let timeout = false
  const writes: string[] = []
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = String(url)
    expect(path.startsWith('https://api.github.com/repos/imba97/draft-flow/')).toBe(true)
    if (init?.method === 'GET') {
      if (path.includes('/git/ref/')) {
        return sha
          ? Response.json({
              object: { type: 'commit', sha }
            })
          : new Response(null, { status: 404 })
      }
      return existing
        ? Response.json({ ...existing, id: 12, draft: false })
        : new Response(null, { status: 404 })
    }
    writes.push(init!.method!)
    const data = JSON.parse(String(init!.body))
    existing = {
      ...existing,
      ...data
    }
    sha ??= data.target_commitish
    if (timeout)
      throw new Error('timeout')
    return Response.json(existing)
  })
  return {
    fetcher,
    writes,
    set: (v: typeof receipt) => {
      existing = v
      sha = v.target_commitish
    },
    timeout: () => { timeout = true }
  }
}

describe('发布 GitHub Release 写入', () => {
  it('创建、回读和重试不会重复创建；同一身份可修复缺失说明', async () => {
    const service = api()
    await publish(receipt, 'test', service.fetcher)
    await publish(receipt, 'test', service.fetcher)
    expect(service.writes).toEqual(['POST'])
    service.set({ ...receipt, body: `${receipt.body.split('\n')[0]}\n缺失` })
    await publish(receipt, 'test', service.fetcher)
    expect(service.writes).toEqual(['POST', 'PATCH'])
  })
  it('响应丢失后查到已创建的记录即成功', async () => {
    const service = api()
    service.timeout()
    await publish(receipt, 'test', service.fetcher)
    expect(service.writes).toEqual(['POST'])
  })
  it('不覆盖无关的标签与 Release，不接收任意标签', async () => {
    const service = api()
    service.set({
      ...receipt,
      target_commitish: '0'.repeat(40)
    })
    await expect(publish(receipt, 'test', service.fetcher)).rejects.toThrow('标签')
    service.set({ ...receipt, body: '其他说明' })
    await expect(publish(receipt, 'test', service.fetcher)).rejects.toThrow('拒绝覆盖')
    await expect(publish({ ...receipt, tag_name: 'main' }, 'test', service.fetcher)).rejects.toThrow('记录不完整')
    expect(service.writes).toEqual([])
  })
})

it('按入稿编号或原运行编号定位附件，不缓存选题和 Release 正文', () => {
  expect(findRelease(book, pending.run)).toBe(pending.run)
  expect(findRelease(book, pending.article.id)).toBe(pending.run)
  expect(findRelease(book, 'DF-999')).toBeUndefined()
  expect(JSON.stringify(book)).not.toContain(pending.article.title)
  const auto = releaseRecord(book, {
    ...pending,
    article: { ...pending.article, topicId: undefined }
  })
  expect(auto.body).not.toMatch(/topics\/|articles\/|undefined/)
})
