import type { DefaultTreeAdapterMap } from 'parse5'
import { parseFragment } from 'parse5'

// 微信编辑器可能把 pre 里的文本换行当成普通空白。只有 br 计作显式换行。
export function codeStructure(html: string) {
  const blocks: string[] = []
  type Node = DefaultTreeAdapterMap['node']
  function content(node: Node): string {
    if (node.nodeName === 'br')
      return '\n'
    if ('value' in node)
      return node.value.replace(/[\r\n]/g, ' ')
    return 'childNodes' in node
      ? node.childNodes.map(content).join('')
      : ''
  }
  function visit(node: Node) {
    if (node.nodeName === 'pre')
      blocks.push(content(node))
    else if ('childNodes' in node)
      node.childNodes.forEach(visit)
  }
  visit(parseFragment(html))
  return blocks
}
