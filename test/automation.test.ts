import type { Store } from '../src/automation/repo.ts'
import type { Client } from '../src/wechat/api.ts'
import { Buffer } from 'node:buffer'
import { expect, it, vi } from 'vitest'
import { hash, loadBook, persist } from '../src/automation/data.ts'
import { reconcile, settle, signature } from '../src/automation/delivery.ts'
import { syncIssues } from '../src/automation/issues.ts'
import { nextStep } from '../src/automation/job.ts'
import { base, endpoint, readBatch } from '../src/automation/repo.ts'
import { changed, discover, evaluation, history, matchIdeas, organize, reopen, version } from '../src/automation/topics.ts'

function empty(): Store {
  const files = new Map<string, string>()
  return {
    files,
    commit: vi.fn((entries: Map<string, string>) => {
      for (const [path, text] of entries) files.set(path, text)
    })
  }
}
const issue = {
  repository_url: endpoint,
  number: 1,
  user: { login: 'imba97', id: 10150208 },
  state: 'open',
  title: '怎么选择项目',
  body: '示例 https://github.com/demo/repo'
}
const c = {
  id: 'example',
  title: '示例',
  summary: '做一个示例',
  repo: 'https://github.com/demo/repo'
}
const post = {
  id: 'DF-001',
  title: '示例文章',
  topicId: 'TP-001',
  angle: '编辑角度',
  project: 'demo',
  links: [c.repo],
  draftedAt: '2026-01-01'
}

it('只收录作者本人，落库后回执，重复运行不重复回复', async () => {
  const store = empty()
  let replies = 0
  const comments: unknown[] = []
  const request = vi.fn(async (path: string, method?: string, data?: object) => {
    if (path.startsWith('/issues?')) {
      return [
        issue,
        {
          ...issue,
          user: { login: 'imba97', id: 1 },
          number: 2
        },
        { ...issue, pull_request: {}, number: 3 },
        {
          ...issue,
          number: 4,
          user: { login: 'someone', id: 10150208 }
        },
        { ...issue, number: 5, repository_url: 'elsewhere' },
        { ...issue, number: 6, body: 'token=abc' }
      ]
    }
    expect(store.files.has('topics/TP-001.md')).toBe(true)
    if (method === 'POST') {
      replies++
      comments.push({ ...data, user: issue.user })
      return {}
    }
    if (path.includes('comments'))
      return comments
    if (method === 'PATCH')
      expect(data).toEqual({ state: 'closed' })
    return issue
  })
  await syncIssues(store, loadBook(store), request)
  const first = [...store.files]
  await syncIssues(store, loadBook(store), request)
  expect(replies).toBe(1)
  expect([...store.files]).toEqual(first)
  expect(loadBook(store).topics).toMatchObject([
    {
      id: 'TP-001',
      issueNumbers: [1],
      link: c.repo
    }
  ])
  expect(request.mock.calls.filter(args => args[1] === 'PATCH')).toHaveLength(2)
})
it('写入失败或保存后作者修改时不回复不关闭', async () => {
  for (const fail of [true, false]) {
    const store = empty()
    if (fail)
      store.commit = () => { throw new Error('conflict') }
    const request = vi.fn(async (path: string) => path.startsWith('/issues?')
      ? [issue]
      : { ...issue, body: '新内容' })
    const sync = syncIssues(store, loadBook(store), request)
    if (fail)
      await expect(sync).rejects.toThrow('conflict')
    else await sync
    expect(request.mock.calls).toHaveLength(fail ? 1 : 2)
  }
})
it('空跑不调用 AI，忽略生成的仓库与顺序，发生实质变化时挖掘', async () => {
  const store = empty()
  const book = loadBook(store)
  const call = vi.fn(async () => ({
    provider: 'test',
    model: 'demo',
    value: '',
    structured: {
      ideas: [
        { index: 0, title: '测试主题', angle: '如何使用' }
      ]
    }
  }))
  const candidates = [
    c,
    { ...c, repo: base }
  ]
  expect(changed(book, candidates)).toEqual([c])
  await discover(call, book, candidates)
  await discover(call, book, candidates.reverse())
  expect(call).toHaveBeenCalledTimes(1)
  expect(nextStep(book, 'create', '1', true, false, candidates)).toBe('check')
  expect(nextStep(book, 'discover', '1', true, false, candidates)).toBe('done')
  book.state.evaluated = evaluation(book)
  expect(nextStep(book, 'create', '1', true, false, candidates)).toBe('done')
  expect(nextStep(book, 'create', '1', false, true, candidates)).toBe('check')
  expect(changed(book, [
    { ...c, summary: '更新' }
  ])).toHaveLength(1)
  book.state.organized = evaluation(book)
  await organize(call, book)
  expect(call).toHaveBeenCalledTimes(1)
})
it('未核实投递只核对，成功后原子记账，同一次运行不重复写稿', async () => {
  const store = empty()
  const book = loadBook(store)
  book.topics.push({
    source: 'ai',
    id: 'TP-001',
    title: '想法',
    version: hash(c),
    status: 'pending',
    issueNumbers: [],
    angle: '角度'
  })
  const html = '<p>仅本地的测试正文</p>'
  book.state.pending = {
    run: '1',
    signature: signature(post.title, '作者', c.repo, html),
    article: post
  }
  persist(store, book, 'pending')
  expect([
    ...store.files.values()
  ].join()).not.toContain('仅本地的测试正文')
  const actual = loadBook(store)
  expect(hash(actual.state.pending)).toBe(hash(book.state.pending))
  expect(actual.articles).toHaveLength(0)
  expect(nextStep(actual, 'create', '2', true, false, [c])).toBe('recover')
  const api = {
    find: async () => 'mock',
    read: async () => [
      {
        title: post.title,
        author: '作者',
        content: html,
        content_source_url: c.repo
      }
    ]
  } as unknown as Client
  expect(await reconcile(api, actual.state.pending!)).toBe(true)
  expect(await reconcile(api, {
    ...actual.state.pending!,
    signature: hash('different')
  })).toBe(false)
  settle(actual, '2', 'verified')
  persist(store, actual, 'finish')
  expect(loadBook(store).articles).toEqual([post])
  expect(loadBook(store).topics[0]?.status).toBe('used')
  expect(nextStep(actual, 'create', '1', false, true, [c])).toBe('done')
  expect(() => settle(actual, '2', 'verified')).toThrow()
})
it('按运行计数，配置问题立即暂停，恢复不写稿', () => {
  const book = loadBook(empty())
  for (const id of ['1', '1', '2'])settle(book, id, 'failed')
  expect(book.state.failures).toBe(2)
  settle(book, '3', 'failed')
  expect(nextStep(book, 'create', '4', true, false, [c])).toBe('done')
  expect(nextStep(book, 'resume', '4', false, false, [])).toBe('resume')
  settle(book, '4', 'resume')
  expect(book.state.paused).toBe(false)
  settle(book, '5', 'failed', true)
  expect(book.state.paused).toBe(true)
})
it('拒绝把凭据写入公开索引', () => {
  const store = empty()
  const book = loadBook(store)
  book.topics.push({
    source: 'ai',
    id: 'TP-001',
    title: '含有 github_pat_example',
    version: hash(c),
    status: 'pending',
    issueNumbers: [],
    angle: '角度'
  })
  expect(() => persist(store, book, 'bad')).toThrow()
  expect(store.files.size).toBe(0)
})

it('只在失败选题关联的材料更新时恢复原编号和反馈', () => {
  const book = loadBook(empty())
  book.topics.push({
    id: 'TP-001',
    title: '原题',
    angle: '角度',
    source: 'ai',
    version: version(c),
    link: c.repo,
    issueNumbers: [],
    feedback: '待查证',
    status: 'failed'
  })
  reopen(book, [
    c,
    { ...c, repo: base }
  ])
  expect(book.topics[0]?.status).toBe('failed')
  reopen(book, [
    { ...c, summary: '补充说明' }
  ])
  expect(book.topics[0]).toMatchObject({ id: 'TP-001', status: 'pending', feedback: '待查证' })
})

it('批量匹配覆盖前六十条以外的材料，优先取回同项目历史', async () => {
  const materials = [
    ...Array.from({ length: 65 }, () => ({ ...c, id: 'none', repo: base })),
    { ...c, title: 'spectrogram' }
  ]
  const ideas = Array.from({ length: 9 }, (_, i) => ({
    id: String(i),
    version: hash(i),
    source: 'manual' as const,
    title: 'spectrogram',
    angle: '测试',
    status: 'pending' as const,
    issueNumbers: []
  }))
  const call = vi.fn(async ({ prompt }: { prompt: string }) => {
    const { batch } = JSON.parse(prompt)
    return {
      value: '',
      provider: 'test',
      model: 'test',
      structured: {
        indices: batch.map(() => 65)
      }
    }
  })
  expect((await matchIdeas(call, ideas, materials)).size).toBe(9)
  expect(call).toHaveBeenCalledTimes(2)
  const book = loadBook(empty())
  book.articles = [
    {
      ...post,
      highlights: ['原有用法']
    },
    ...Array.from({ length: 55 }, () => ({
      ...post,
      links: [base]
    }))
  ]
  expect(history(book, [c])[0]?.highlights).toEqual(['原有用法'])
})

it('批量读取按字节拆分 Git 对象，拒绝缺失、截断和多余响应', () => {
  const paths = ['topics/TP-001.md', 'articles/DF-001.json']
  const bodies = ['多行中文\n\n下一段\n', '{"title":"示例"}']
  const bytes = Buffer.from(bodies.map(s => `a123 blob ${Buffer.byteLength(s)}\n${s}\n`).join(''))
  expect([
    ...readBatch(paths, bytes).values()
  ]).toEqual(bodies)
  expect(() => readBatch(paths, Buffer.from('abc missing\n'))).toThrow('缺失')
  expect(() => readBatch(paths, bytes.subarray(0, -1))).toThrow('不完整')
  expect(() => readBatch(paths.slice(0, 1), bytes)).toThrow('异常')
})
