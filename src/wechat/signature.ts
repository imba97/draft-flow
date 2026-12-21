import type { News } from './api.ts'
import { hash } from '../automation/data.ts'
import { plainText } from '../collect/sources.ts'
import { codeStructure } from '../render/code.ts'
import { listStructure } from '../render/lists.ts'

// 旧记录只能核对不带图片的草稿。
export function signature(title: string, author: string, source: string, html: string) {
  return hash([
    title,
    author,
    source,
    plainText(html).replace(/\s+/g, ''),
    listStructure(html),
    ...codeStructure(html),
    html.match(/<img\b/gi)?.length ?? 0
  ])
}

export function newsSignature(item: Omit<News, 'digest'>) {
  const { title, author, content, thumb_media_id: cover, content_source_url: url } = item
  // 微信回读可能改写尺寸、参数和 src 属性。
  const images = Array.from(content.matchAll(/<img\b[^>]*>/gi), ([tag]) => {
    const src = tag.match(/\s(?:data-)?src=["']([^"']+)["']/i)?.[1]
    if (!src)
      throw new Error('回读图片缺少地址')
    const parsed = new URL(src)
    return parsed.hostname + parsed.pathname.replace(/\/\d+$/, '')
  })
  return hash([
    signature(title, author, url ?? '', content),
    cover,
    images
  ])
}
