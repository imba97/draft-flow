import MarkdownIt from 'markdown-it'
import { compactLists } from './lists.ts'
import { escapeText as esc } from './svg.ts'

function linkLabels(value: string) {
  return value.replace(/(?<!!)\[([^\]\n]+)\]\\?\(<?(?:https?\\?:\/\/|mailto:)(?:[^()\n]|\([^()\n]*\))*\)/gi, '$1')
}

export function articleMarkdown() {
  const md = new MarkdownIt({ html: false, linkify: false }).disable('image')
  // 解析链接以保留名称和名称内部的排版，微信正文与预览都不生成锚点。
  md.renderer.rules.link_open = () => ''
  md.renderer.rules.link_close = () => ''
  // 转义过的括号会被解析为普通文本。只处理文本节点，不碰代码示例。
  md.renderer.rules.text = (tokens, i) => md.utils.escapeHtml(linkLabels(tokens[i]!.content))
  // 保留代码里的空行和缩进。Markdown 解析器补在块末的一个换行无需显示。
  md.renderer.rules.code_block = (tokens, i) => {
    const token = tokens[i]!
    const language = token.info.trim().split(/\s+/)[0]
    const attr = language
      ? ` class="language-${esc(language)}"`
      : ''
    const lines = token.content.replace(/\n$/, '').split('\n').map(line =>
      md.utils.escapeHtml(line.replaceAll('\t', '    ')).replace(/^ +| {2,}/g, spaces => '&nbsp;'.repeat(spaces.length)))
    return `<pre><code${attr}>${lines.join('<br>')}</code></pre>\n`
  }
  md.renderer.rules.fence = md.renderer.rules.code_block

  return md
}

const parser = articleMarkdown()
// 本地 Markdown 源稿仍保留代码、列表等排版，只去掉正文链接语法。
export function withoutLinks(source: string) {
  const lines = source.split('\n')
  const protectedLines = new Set<number>()
  for (const token of parser.parse(source, {})) {
    if (!token.map || !['fence', 'code_block'].includes(token.type))
      continue
    for (let i = token.map[0]; i < token.map[1]; i++)
      protectedLines.add(i)
  }
  return lines.map((line, i) => {
    if (protectedLines.has(i))
      return line
    return line.split(/(\x60+[^\x60]*\x60+)/g).map((part, index) => index % 2
      ? part
      : linkLabels(part)).join('')
  }).join('\n')
}

export function renderMarkdown(text: string) {
  return compactLists(parser.render(text))
}
