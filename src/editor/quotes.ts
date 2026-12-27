import type { EvidenceSource } from './article.ts'
import { z } from 'zod'

type Source = Pick<EvidenceSource, 'id' | 'body'>

export const evidenceSchema = z.strictObject({
  claim: z.string().trim().min(1).max(180).describe('一个可独立核对的事实，不超出所选原文，也不恢复已删去的断言'),
  source: z.string().regex(/^S\d+$/),
  quote: z.string().trim().min(6).max(400).describe('逐字引用对应来源中连续的 6 到 400 个字符，不翻译、不拼接、不加省略号')
})

// 以原文偏移定位。优先在句末或词间切分，保留短尾句，避免把一行的最后几个字丢掉。
function slices({ id, body }: Source) {
  const chunks = []
  for (const match of body.matchAll(/[^\r\n]+/g)) {
    const line = match[0].trimEnd()
    let offset = 0
    while (offset < line.length) {
      const rest = line.slice(offset).trimStart()
      if (!rest)
        break
      offset = line.length - rest.length
      let size = rest.length
      if (size > 120) {
        const limit = Math.min(120, size - 6)
        const head = rest.slice(0, limit)
        const stop = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'), head.lastIndexOf('. '))
        const space = head.lastIndexOf(' ')
        size = stop >= 48
          ? stop + 1
          : space >= 48
            ? space
            : limit
        if (/[\uD800-\uDBFF]/.test(rest[size - 1]!))
          size--
      }
      const quote = rest.slice(0, size).trimEnd()
      const start = match.index + offset
      chunks.push({
        id: `${id}-Q${chunks.length + 1}`,
        source: id,
        quote,
        start,
        end: start + quote.length
      })
      offset += size
    }
  }
  return chunks
}

// 编号切片可能落在半句中。只在同一行内向两端找句界，始终从原文截取连续范围。
function completeQuote(body: string, start: number, end: number) {
  const stop = /[。！？\r\n]|[.!?](?=\s|$)/g
  const head = body.slice(0, start)
  const last = Array.from(head.matchAll(stop)).at(-1)
  const left = last
    ? last.index + 1
    : 0
  const tail = body.slice(end)
  const next = tail.matchAll(stop).next().value
  const right = /[。！？.!?]$/.test(body.slice(start, end))
    ? end
    : next
      ? end + next.index + 1
      : body.length
  const filled = body.slice(left, right).trim()
  return filled.length <= 400
    ? filled
    : body.slice(start, end)
}

export function passages(sources: Source[]) {
  return sources.flatMap(slices).filter(q => q.quote.length >= 6).map(({ source, quote }) => ({ source, quote }))
}

export function quoteBook(sources: Source[], claimSchema = evidenceSchema.shape.claim) {
  const chunks = sources.flatMap(slices)
  const bodies = new Map(sources.map(s => [s.id, s.body]))
  const positions = new Map(chunks.map((q, index) => [q.id, index]))
  const quotes = Object.fromEntries(chunks.map(q => [q.id, q.quote]))
  const choice = z.strictObject({
    claim: claimSchema,
    quoteIds: z.array(z.string().regex(/^S\d+-Q[1-9]\d*$/)).min(1).max(3).describe('从 quotes 原样选择 1 至 3 个 ID。同一来源按顺序相邻，覆盖完整论断。不要计算数组下标')
  }).transform(({ claim, quoteIds }, ctx) => {
    const offset = positions.get(quoteIds[0]!)
    const selected = offset === undefined
      ? []
      : chunks.slice(offset, offset + quoteIds.length)
    const first = selected[0]
    const last = selected.at(-1)
    if (!first || !last || first.source !== last.source || quoteIds.some((id, i) => id !== selected[i]?.id)) {
      ctx.addIssue({
        code: 'custom',
        path: ['quoteIds'],
        message: '选择 quotes 中同来源、连续且正序的 ID，不可跳号或重复'
      })
      return z.NEVER
    }
    const quote = completeQuote(bodies.get(first.source)!, first.start, last.end)
    if (quote.length < 6 || quote.length > 400) {
      ctx.addIssue({
        code: 'custom',
        path: ['quoteIds'],
        message: '所选连续原文须为 6 到 400 个字符'
      })
      return z.NEVER
    }
    return { claim, source: first.source, quote }
  })
  return { quotes, choice }
}
