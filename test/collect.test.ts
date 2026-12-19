import { describe, expect, it } from 'vitest'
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

  it('指定不存在的项目时不偷换选题', () => {
    expect(shortlist(blogEntries(xml), [], 'unrelated')).toEqual([])
  })
})
