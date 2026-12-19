import type { TextCaller } from '@ci-kit/roundtable'
import type { Source } from '../collect/sources.ts'
import type { Line } from './desk.ts'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { ask } from './model.ts'

const short = (size: number) => z.string().trim().min(1).max(size)
const sourceId = z.string().regex(/^S\d+$/)

export const figureSchema = z.object({
  kind: z.enum(['flow', 'architecture', 'comparison']),
  title: short(24),
  steps: z.array(z.object({
    label: short(18),
    detail: short(30)
  })).min(2).max(6),
  sources: z.array(sourceId).min(1)
})

export const articleSchema = z.object({
  title: short(40),
  summary: short(120),
  cover: z.tuple([
    short(12),
    short(12)
  ]),
  body: z.string().trim().min(100).max(6000),
  figure: figureSchema.nullable(),
  evidence: z.array(z.object({
    claim: short(180),
    source: sourceId,
    quote: short(120).min(6)
  })).min(2).max(12),
  aside: z.array(z.number().int().nonnegative()).max(3).optional(),
  changes: z.array(short(240)).default([])
})

export type Article = z.infer<typeof articleSchema>
export type EvidenceSource = Source & { id: string }

export function rules(task: 'select' | 'write' | 'review') {
  const shared = readFileSync('guidance/writing.md', 'utf8')
  return `${shared}\n\n${readFileSync(`prompts/${task}.md`, 'utf8')}`
}

export function verify(article: Article, sources: EvidenceSource[]) {
  const issues: string[] = []
  const slots = article.body.split('[[figure]]').length - 1
  if (slots !== Number(Boolean(article.figure)) || (slots && !/^\[\[figure\]\]$/m.test(article.body)))
    issues.push('图位必须与配图一一对应，单独成行')
  if (/!\[.*?\]\(|<\w[^>]*>|^#\s/m.test(article.body))
    issues.push('删除外部图片、HTML 或重复的一级标题')
  if (/AKLT[A-Z0-9]{12,}|BEGIN [A-Z ]*PRIVATE KEY|sk-[\w-]{20,}|Bearer\s+[\w.-]{15,}/i.test(JSON.stringify(article)))
    issues.push('移除可能的凭据')

  const ids = new Map(sources.map(s => [s.id, s.body]))
  for (const id of article.figure?.sources ?? []) {
    if (!ids.has(id))
      issues.push(`图示引用的 ${id} 不存在`)
  }
  for (const e of article.evidence) {
    if (!ids.get(e.source)?.includes(e.quote))
      issues.push(`${e.source} 中找不到逐字引文「${e.quote}」，重新选取原文连续短句`)
  }
  return issues
}

export function excerpt(article: Article, comments: Line[]) {
  const indices = article.aside ?? []
  if (indices.length < 2 || indices.some((i, j) => i !== indices[0]! + j || !comments[i]))
    return []
  const lines = indices.map(i => comments[i]!)
  if (new Set(lines.map(l => l.name)).size < 2 || lines.some(l => /[<>[\]]|https?:/i.test(l.content)))
    return []
  return lines
}

export async function review(call: TextCaller, article: Article, sources: EvidenceSource[], extra: Line[]) {
  const problems = verify(article, sources)
  const verdict = await ask(call, rules('review'), { sources, article, extra }, z.object({
    pass: z.boolean(),
    issues: z.array(z.string()),
    note: z.string()
  }))
  return {
    pass: verdict.pass && !problems.length && !verdict.issues.length,
    issues: [
      ...problems,
      ...verdict.issues
    ],
    note: verdict.note
  }
}
