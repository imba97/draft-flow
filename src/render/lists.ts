import type { DefaultTreeAdapterMap } from 'parse5'
import { parseFragment } from 'parse5'

// 只压紧列表直接子节点之间的空白。保留项内的段落、嵌套列表和代码缩进。
export function compactLists(html: string) {
  return html.replace(/(<(?:ol|ul)\b[^>]*>|<\/li>)\s+(?=<(?:li\b|\/(?:ol|ul)>))/gi, '$1')
}

export function listStructure(html: string) {
  const result: string[] = []
  type Node = DefaultTreeAdapterMap['node']
  function words(node: Node): string {
    if ('value' in node)
      return node.value.replace(/[\s\u200B]/g, '')
    return 'childNodes' in node
      ? node.childNodes.map(words).join('')
      : ''
  }
  function visit(node: Node) {
    if (!('childNodes' in node))
      return
    if (node.nodeName === 'ol' || node.nodeName === 'ul') {
      if (!node.childNodes.length || node.childNodes.some(c => c.nodeName !== 'li' || !words(c)))
        throw new Error('列表存在空项或多余节点')
      const start = 'attrs' in node && node.attrs.find(a => a.name === 'start')?.value
      result.push(JSON.stringify([
        node.nodeName,
        start || '1',
        ...node.childNodes.map(words)
      ]))
    }
    node.childNodes.forEach(visit)
  }
  visit(parseFragment(html))
  return result
}
