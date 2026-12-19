import { describe, expect, it } from 'vitest'
import { expand, redact } from '../src/collect/online.ts'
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
