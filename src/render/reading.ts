import type { Source } from '../collect/sources.ts'
import { publicSources } from '../collect/research.ts'
import { articleMarkdown } from './markdown.ts'

const md = articleMarkdown()

// 只有核实过的公开来源能进入文末。作者原文中引用的任意网址不自动收录。
export function readingList(sources: Source[]) {
  const seen = new Set<string>()
  return publicSources(sources).flatMap(({ title, url }) => {
    const address = url.replace(/^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/HEAD\/README\.md$/, 'https://github.com/$1')
    if (seen.has(address))
      return []
    seen.add(address)
    const label = md.parseInline(title, {}).flatMap(token => token.children ?? []).filter(t => t.type === 'text' || t.type === 'code_inline').map(t => t.content).join('').trim()
    return [
      { title: label, url: address }
    ]
  })
}
