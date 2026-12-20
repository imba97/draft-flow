import { Buffer } from 'node:buffer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { collect, expand, redact } from '../src/collect/online.ts'
import { blogEntries, githubEntries, projectEntries, shortlist } from '../src/collect/sources.ts'

const xml = `<rss><channel><item>
  <title><![CDATA[随时启动日志收集]]></title>
  <link>https://imba97.com/post/821</link>
  <content:encoded><![CDATA[<p>用 Flash Debug 调试</p><script>ignore()</script>]]></content:encoded>
</item></channel></rss>`

describe('在线素材整理', () => {
  it('读取单篇 RSS 正文并按项目名关联组织仓库', () => {
    const projects = projectEntries({
      projects: [
        {
          id: 'flash-debug',
          name: 'Flash Debug',
          description: '日志',
          repository: 'https://github.com/flash-debug-js/flash-debug'
        }
      ]
    })
    const result = shortlist(blogEntries(xml), projects, 'flash-debug')
    expect(result).toHaveLength(1)
    expect(result[0]?.blog?.body).toBe('用 Flash Debug 调试')
    expect(result[0]?.repo).toBe(projects[0]?.repo)
  })

  it('让选题和写稿都能看到原文日期，以正文为准', async () => {
    const feed = xml.replace('<link>', `<pubDate>Tue, 18 Nov 2025 14:21:07 GMT</pubDate>
      <description>与原文冲突的摘要</description><link>`)
    const candidate = blogEntries(feed)[0]!
    expect(candidate.summary).toBe('用 Flash Debug 调试')
    expect(candidate.blog?.publishedOn).toBe('2025-11-18')
    expect((await expand(candidate, []))[0]?.publishedOn).toBe('2025-11-18')
  })

  it('按北京时区处理跨年日期，缺失或无效的日期留空', () => {
    const date = (raw: string) => blogEntries(xml.replace('<link>', `<pubDate>${raw}</pubDate><link>`))[0]?.blog?.publishedOn
    expect(date('Wed, 31 Dec 2025 16:30:00 GMT')).toBe('2026-01-01')
    expect(date('unknown')).toBeUndefined()
    expect(blogEntries(xml)[0]?.blog?.publishedOn).toBeUndefined()
  })

  it('排除外站文章、派生仓库及不合法的仓库地址', () => {
    expect(blogEntries(xml.replace('imba97.com', 'elsewhere.org'))).toEqual([])
    expect(projectEntries({
      projects: [
        { repository: 'file:///secret' }
      ]
    })).toEqual([])
    expect(githubEntries([
      {
        full_name: 'imba97/example',
        fork: true,
        archived: false,
        description: null
      }
    ])).toEqual([])
  })

  it('文章编号和完整 URL 必须精确匹配', () => {
    const blogs = blogEntries(xml)
    expect(shortlist(blogs, [], '82')).toEqual([])
    expect(shortlist(blogs, [], 'https://imba97.com/post/82')).toEqual([])
    expect(shortlist(blogs, [], 'https://imba97.com/post/821/')).toHaveLength(1)
  })

  it('清理凭据和服务器地址，保留本地示例', () => {
    expect(redact('127.0.0.1\nAPI_KEY=placeholder\n192.0.2.3')).toBe('127.0.0.1\n\n[地址]')
  })

  it('指定不存在的项目时不偷换选题', () => {
    expect(shortlist(blogEntries(xml), [], 'unrelated')).toEqual([])
  })
})

describe('指定公开 GitHub 仓库', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('组织仓库直接读取一次 README，选题和写稿使用同一份清理后的原文', async () => {
    const fetch = vi.fn(async () => new Response('# 示例\nAPI_KEY=example\n正文说明'))
    vi.stubGlobal('fetch', fetch)
    const batch = await collect('https://github.com/org/example.git/#readme')
    expect(batch.candidates).toHaveLength(1)
    const candidate = batch.candidates[0]!
    expect(candidate.summary).toBe('# 示例 正文说明')
    const [source] = await expand(candidate, [])
    expect(source?.url).toBe('https://github.com/org/example')
    expect(source?.body).toBe('# 示例\n\n正文说明')
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://raw.githubusercontent.com/org/example/HEAD/README.md', expect.objectContaining({ redirect: 'error' }))
  })

  it('默认文件不可用时读取 GitHub API 返回的 README', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockResolvedValueOnce(Response.json({
        encoding: 'base64',
        content: Buffer.from('公开说明').toString('base64')
      }))
    vi.stubGlobal('fetch', fetch)
    const batch = await collect('https://github.com/hobo-rs/hobo')
    expect(fetch.mock.calls[1]?.[0]).toBe('https://api.github.com/repos/hobo-rs/hobo/readme')
    expect(batch.candidates[0]?.summary).toBe('公开说明')
  })

  it('拒绝非仓库根路径，读取失败时不换题', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 404 }))
    vi.stubGlobal('fetch', fetch)
    for (const path of [
      'org/..',
      'org/example/blob/main/README.md',
      'org/example%2fpath',
      'org'
    ])
      await expect(collect(`https://github.com/${path}`)).rejects.toThrow(/仓库根链接/)
    expect(fetch).not.toHaveBeenCalled()
    await expect(collect('https://github.com/owner/private')).rejects.toThrow(/公开 README/)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
