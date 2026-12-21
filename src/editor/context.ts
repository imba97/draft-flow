import type { EvidenceSource } from './article.ts'
import MarkdownIt from 'markdown-it'

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
function terms(text: string) {
  return new Set(Array.from(segmenter.segment(text.toLowerCase()))
    .filter(s => s.isWordLike && s.segment.length >= 2)
    .map(s => s.segment))
}

const md = new MarkdownIt()

// 围栏中的安装命令必须同时出现或一起省略，不能只保留第一行。
function fragments(body: string) {
  const lines = body.split('\n')
  const fences = new Map<number, number>()
  for (const token of md.parse(body, {})) {
    if ((token.type === 'fence' || token.type === 'code_block') && token.map)
      fences.set(token.map[0], token.map[1])
  }
  const parts: string[] = []
  for (let i = 0; i < lines.length;) {
    const end = fences.get(i)
    if (end) {
      parts.push(lines.slice(i, end).join('\n'))
      i = end
    }
    else {
      const line = lines[i++]!.trim()
      if (line)
        parts.push(line)
    }
  }
  return parts
}

// 只在模型输入中裁短，保留原文顺序、编号、日期及原图索引。独立审核始终读取完整来源。
export function relevant(sources: EvidenceSource[], subject: string, budget: number) {
  const keys = terms(subject)
  const share = Math.floor(budget / sources.length)
  return sources.map(({ id, title, body, publishedOn, photos }) => {
    const blocks = fragments(body)
    const ranked = blocks.map((text, index) => {
      let score = index === 0
        ? 1
        : 0
      for (const word of terms(text)) {
        if (keys.has(word)) {
          score += word.length > 3
            ? 2
            : 1
        }
      }
      if (/^(?:\x60{3}|~{3})/.test(text))
        score += 3
      return { text, index, score }
    }).sort((a, b) => b.score - a.score)
    let remaining = share
    const kept = ranked.filter(({ text }) => {
      if (remaining < text.length + 1)
        return false
      remaining -= text.length + 1
      return true
    }).sort((a, b) => a.index - b.index)
    return {
      id,
      title,
      publishedOn,
      photos: photos?.map(({ id, title }) => ({ id, title })),
      body: body.length <= share
        ? body
        : kept.map(b => b.text.trim()).join('\n')
    }
  })
}
