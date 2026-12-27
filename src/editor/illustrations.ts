import type { EvidenceSource } from './article.ts'
import MarkdownIt from 'markdown-it'
import { z } from 'zod'
import { figureSchema, validBranch } from './article.ts'

const parser = new MarkdownIt({ html: true })
const slot = /^\[\[(?:photo:P[1-4]|figure)\]\]$/

// 只分隔顶层普通段落中已经独占一行的图位，保留原来的图序和所属段落。
export function separateImages(body: string) {
  const lines = body.split('\n')
  const gaps = new Set<number>()
  const tokens = parser.parse(body, {})
  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'inline' || token.level !== 1 || !token.map || tokens[index - 1]?.type !== 'paragraph_open')
      continue
    if (token.children?.some(t => t.type === 'code_inline' && /\[\[(?:figure|photo:)/.test(t.content)))
      continue
    const [start, end] = token.map
    for (let i = start; i < end; i++) {
      if (!slot.test(lines[i]!.trim()) || /^(?:\t| {4})/.test(lines[i]!))
        continue
      // 字符图、图片说明仍交给作者处理，不能靠空行绕过版式检查。
      if (/[→↓←↑]|^(?:图注|图示)[：:]/.test(lines[i + 1] ?? ''))
        continue
      lines[i] = lines[i]!.trim()
      if (lines[i - 1]?.trim())
        gaps.add(i)
      if (lines[i + 1]?.trim())
        gaps.add(i + 1)
    }
  }
  return lines.flatMap((line, i) => gaps.has(i)
    ? ['', line]
    : [line]).join('\n')
}

export function diagramSchema(sources: EvidenceSource[]) {
  return figureSchema.extend({
    sources: z.array(z.enum(sources.map(s => s.id))).min(1).describe('只选能直接证明图中关系的来源编号')
  }).refine(f => f.kind !== 'branch' || validBranch(f), {
    path: ['inputs'],
    message: '分支图至少四项，必须指定 inputs，其余节点为一个处理节点和一至三个输出'
  })
}
