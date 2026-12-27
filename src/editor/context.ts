import type { EvidenceSource } from './article.ts'
import MarkdownIt from 'markdown-it'

// 只把文字模型用得到的原图编号交给编辑，不暴露图片摘要和未选用的图片地址。
export function editorialSources(sources: EvidenceSource[], includeText = true) {
  return sources.map(({ id, title, url, publishedOn, body, photos }) => ({
    id,
    title,
    url,
    publishedOn,
    body: includeText ? body : undefined,
    photos: photos?.map(({ id, title }) => ({ id, title }))
  }))
}

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
export function terms(text: string) {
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
  if (!sources.length)
    return []
  const share = Math.floor(budget / sources.length)
  const selected = sources.map(() => new Map<number, string>())
  const spare: { text: string, index: number, score: number, source: number }[] = []
  let remaining = budget
  function take(source: number, index: number, text: string) {
    const kept = selected[source]!
    const cost = text.length + Number(kept.size > 0)
    if (cost > remaining)
      return
    kept.set(index, text)
    remaining -= cost
  }
  sources.forEach(({ body }, source) => {
    if (body.length <= share) {
      take(source, 0, body)
      return
    }
    const ranked = fragments(body).map((text, index) => {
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
      return { text, index, score, source }
    }).sort((a, b) => b.score - a.score)
    const before = remaining
    for (const part of ranked) {
      if (before - remaining + part.text.length + Number(selected[source]!.size > 0) <= share)
        take(source, part.index, part.text)
      else spare.push(part)
    }
  })
  for (const part of spare.sort((a, b) => b.score - a.score))
    take(part.source, part.index, part.text)
  return sources.map(({ id, title, publishedOn, photos }, i) => ({
    id,
    title,
    publishedOn,
    photos: photos?.map(({ id, title }) => ({ id, title })),
    body: Array.from(selected[i]!).sort(([a], [b]) => a - b).map(([,text]) => text).join('\n')
  }))
}
