import type { Article, EvidenceSource } from '../editor/article.ts'
import type { Line } from '../editor/desk.ts'
import { Buffer } from 'node:buffer'
import MarkdownIt from 'markdown-it'
import { publicSources } from '../collect/research.ts'
import { escapeText as esc } from '../render/graphics.ts'
import { compactLists, listStructure } from '../render/lists.ts'
import { media, renderParts } from '../render/media.ts'

const md = new MarkdownIt({ html: false }).disable(['image', 'link', 'autolink'])
const styles: Record<string, string> = {
  p: 'margin:0 0 18px;line-height:1.85;',
  h2: 'font-size:19px;font-weight:bold;margin:32px 0 16px;color:#12675e;',
  h3: 'font-size:17px;font-weight:bold;margin:24px 0 12px;color:#12675e;',
  strong: 'color:#12675e;font-weight:bold;',
  blockquote: 'margin:16px 0;padding:12px 16px;border-left:4px solid #18887d;background:#eff7f5;',
  pre: 'margin:18px 0;padding:14px;border-radius:8px;background:#13263a;color:#f1f7ff;white-space:pre-wrap;text-align:left;word-break:normal;overflow-wrap:anywhere;font:13px/1.65 monospace;'
}

md.renderer.rules.code_inline = (tokens, i) =>
  `<code style="font-family:monospace;background:#eef5f3;padding:2px 4px;color:#12675e;word-break:break-all;">${esc(tokens[i]!.content)}</code>`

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

export interface Copy {
  article: Article
  sources: EvidenceSource[]
  extra: Line[]
}

function paragraph(part: string) {
  return compactLists(md.render(part))
    .replace(/<(p|h2|h3|strong|blockquote|pre)>/g, (_, tag: string) => `<${tag} style="${styles[tag]}">`)
}

export function renderContent({ article, sources, extra }: Copy, image?: string | string[]) {
  const images = Array.isArray(image)
    ? image
    : image
      ? [image]
      : []
  const items = media(article, sources)
  if (images.length !== items.length || images.some(i => !i))
    throw new Error('微信配图与文章不一致')
  const body = renderParts(article.body, paragraph, i =>
    `<p style="text-align:center;margin:20px 0;"><img src="${esc(images[i]!)}" alt="${esc(items[i]!.title)}" style="width:100%;height:auto;"></p>`)
  listStructure(body)
  const aside = extra.length
    ? `<h3 style="${styles.h3}">万事屋有话说 · AI 圆桌</h3>${extra.map(l => `<p style="${styles.p}"><strong>${esc(l.name)}</strong>&emsp;${esc(l.content)}</p>`).join('')}`
    : ''
  // 普通公众号正文的外链可能失效，保留可复制的原始地址。
  const links = publicSources(sources).map(({ title, url }) => {
    const link = url.replace(/^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/HEAD\/README\.md$/, 'https://github.com/$1')
    return `<p style="margin:10px 0;word-break:break-all;">${esc(title)}<br>${esc(link)}</p>`
  }).join('')
  const footer = `<section style="margin-top:36px;padding-top:14px;border-top:1px solid #dde6e6;font-size:13px;color:#657578;">延伸阅读${links}</section>`
  const content = `<section style="font-size:16px;line-height:1.85;color:#243445;padding:0 6px;">${body}${aside}${footer}</section>`
  if (content.length >= 20000 || Buffer.byteLength(content) >= 1000000)
    throw new Error('排版后正文超过微信限制')
  return content
}
