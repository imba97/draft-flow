import MarkdownIt from 'markdown-it'
import { compactLists } from './lists.ts'
import { escapeText as esc } from './svg.ts'

export function articleMarkdown() {
  const md = new MarkdownIt({ html: false }).disable(['image', 'link', 'autolink'])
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
export function renderMarkdown(text: string) {
  return compactLists(parser.render(text))
}
