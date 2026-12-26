import type { Book } from '../src/automation/data.ts'
import { expect, it, vi } from 'vitest'
import { loadBook, nextId, persist } from '../src/automation/data.ts'
import { settle } from '../src/automation/delivery.ts'
import { nextStep } from '../src/automation/job.ts'
import { base } from '../src/automation/repo.ts'
import { choices } from '../src/automation/topics.ts'
import { sourceKey, sourceKeys, unused } from '../src/collect/unused.ts'
import { compose } from '../src/editor/compose.ts'
import { temp } from './article-fixture.ts'

const repo = 'https://github.com/flash-debug-js/flash-debug'
const blog = { title: '日志', url: 'https://imba97.com/post/821', body: '文章原文' }
const old = {
  id: '821',
  title: blog.title,
  summary: '旧博客',
  blog,
  repo
}
const fresh = {
  id: 'new',
  title: '另一个项目',
  summary: '新素材',
  repo: 'https://github.com/imba97/new'
}
const written = [
  {
    id: 'DF-003',
    run: '41',
    sources: sourceKeys(old)
  }
]

function existing(): Book {
  return {
    topics: [],
    state: {
      failures: 0,
      paused: false,
      topicFloor: 32,
      written: structuredClone(written)
    }
  }
}

it('按博客和仓库分别去重，换标题、版本、链接形式或直接指定也不会重复创作', async () => {
  const book = existing()
  const call = vi.fn()
  const repeated = [
    { ...old, title: '另一个角度', pushedAt: '2026-12-26' },
    {
      ...fresh,
      blog: { ...blog, url: `${blog.url}/?from=test` }
    },
    { ...fresh, repo: 'https://github.com/FLASH-DEBUG-JS/Flash-Debug.git/' },
    { ...fresh, repo: `${base}.git` }
  ]
  expect(repeated.filter(unused(written))).toEqual([])
  for (const explicit of [true, false]) {
    expect(nextStep(book, 'create', '42', false, explicit, repeated)).toBe('done')
    expect(await choices(call, book, [...repeated, fresh], explicit)).toEqual([
      { c: fresh }
    ])
  }
  expect(call).not.toHaveBeenCalled()
  expect(nextId(written, 'DF')).toBe('DF-004')
  expect(nextId([], 'TP', book.state.topicFloor)).toBe('TP-033')
})

it('有链接和无链接的作者灵感都不能把旧来源带回选题', async () => {
  const book = existing()
  const idea = {
    id: 'TP-033',
    status: 'pending' as const,
    source: 'manual' as const,
    title: '提示',
    angle: '日志',
    issueNumbers: [1],
    version: 'a'.repeat(64)
  }
  book.topics.push({ ...idea, link: repo })
  expect(nextStep(book, 'create', '42', true, false, [old])).toBe('done')
  expect(await choices(vi.fn(), book, [old], false)).toEqual([])
  book.topics.push({
    ...idea,
    id: 'TP-034',
    issueNumbers: [2]
  })
  const selected = await choices(async ({ prompt }) => {
    expect(prompt).not.toContain(old.summary)
    return {
      value: '',
      model: 'mock',
      provider: 'mock',
      structured: {
        indices: [0]
      }
    }
  }, book, [old, fresh], false)
  expect(selected.map(o => o.c.repo)).toEqual([fresh.repo])
})

it('选题工具不接收过往稿件、历史参数或写作范例中的具体项目', async () => {
  const out = await temp()
  const result = await compose({
    out,
    log: () => {},
    batch: {
      candidates: [fresh],
      warnings: [],
      counts: { blogs: 0, projects: 1, repos: 0 }
    },
    call: async ({ prompt, system }) => {
      expect(JSON.parse(prompt)).not.toHaveProperty('history')
      expect(system).not.toMatch(/flash-debug|同一个项目可以再写|history/i)
      expect(prompt).toContain(fresh.title)
      return {
        value: '',
        model: 'mock',
        provider: 'mock',
        structured: { index: -1, angle: '', reason: '资料不足' }
      }
    }
  }, { roundtable: false })
  expect(result).toBeUndefined()
})

it('回读确认才记录指纹，不创建 AI 选题和文章文件，旧文件内容永远不被读取', () => {
  const book = existing()
  const files = new Map([
    ['articles/DF-001.json', '损坏的旧文件'],
    [
      'state/delivery.json',
      JSON.stringify(book.state)
    ]
  ])
  const store = {
    files,
    commit(entries: Map<string, string>) {
      for (const [file, text] of entries)
        files.set(file, text)
    }
  }
  expect(loadBook(store)).toEqual(book)
  book.state.pending = {
    article: {
      id: 'DF-004',
      title: '不保存的标题',
      angle: '不保存的角度',
      draftedAt: '2026-12-26',
      project: 'demo',
      sources: sourceKeys(fresh)
    },
    run: '42',
    signature: 'e'.repeat(64)
  }
  settle(book, '42', 'unknown')
  expect(book.state.written).toHaveLength(1)
  settle(book, '43', 'verified')
  persist(store, book, 'verified')
  expect(loadBook(store).state.written[1]).toEqual({
    id: 'DF-004',
    sources: [
      sourceKey(fresh.repo)
    ],
    run: '42',
    releaseRun: '43'
  })
  expect([
    ...files.values()
  ].join()).not.toMatch(/不保存的|另一个项目|旧博客/)
  expect(files.get('articles/DF-001.json')).toBe('损坏的旧文件')
  expect([
    ...files.keys()
  ].filter(f => f.startsWith('topics/') || f.includes('articles'))).toEqual(['articles/DF-001.json'])
  expect(nextStep(book, 'create', '41', false, false, [fresh])).toBe('done')
})
