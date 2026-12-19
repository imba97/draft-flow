import type { TextCaller } from '@ci-kit/roundtable'
import type { Source } from '../collect/sources.ts'
import type { Line } from './desk.ts'
import { readFileSync } from 'node:fs'
import MarkdownIt from 'markdown-it'
import { z } from 'zod'
import { authorDate, staleTimeIssues } from '../dates.ts'
import { ask } from './model.ts'

const short = (size: number) => z.string().trim().min(1).max(size)
const sourceId = z.string().regex(/^S\d+$/)

export const figureSchema = z.strictObject({
  kind: z.enum(['flow', 'architecture', 'comparison']).describe('顺序步骤、模块依赖或并列对比'),
  title: short(24).describe('图的标题'),
  steps: z.array(z.strictObject({
    label: short(18).describe('节点名称'),
    detail: short(30).describe('具体动作或区别')
  })).min(2).max(6),
  sources: z.array(sourceId).min(1).describe('支持图中关系的材料编号')
})

export const articleSchema = z.strictObject({
  title: short(40).describe('文章标题'),
  summary: short(120).describe('一句话摘要'),
  // 工具参数用同构数组，解析后给渲染器固定长度的元组。
  cover: z.array(short(12)).length(2).pipe(z.tuple([
    z.string(),
    z.string()
  ])).describe('封面上下两行文字，连起来能独立理解'),
  body: z.string().trim().min(100).max(6000).describe('Markdown 正文。配图时用空行隔开单独一行的 [[figure]]'),
  figure: figureSchema.nullable().describe('正文配图方案，无需配图时为 null'),
  evidence: z.array(z.strictObject({
    claim: short(180).describe('文中的具体论断'),
    source: sourceId.describe('来源编号，如 S1'),
    quote: short(120).min(6).describe('从对应来源逐字复制的连续原文，不能翻译或省略')
  })).min(2).max(12).describe('覆盖关键论断、命令和图中关系的证据'),
  aside: z.array(z.number().int().nonnegative()).min(2).max(3).optional().describe('可选彩蛋，使用本次 comments 中从零开始的连续发言序号，没有彩蛋就省略'),
  changes: z.array(short(240)).default([]).describe('修订时记录具体改动，初稿留空')
})

// 署名由程序统一设置，旧版稿件可以没有 author。
export const articleAuthor = 'imba久期BOT'
export const savedArticleSchema = articleSchema.extend({
  author: z.literal(articleAuthor).default(articleAuthor)
})

export const reviewSchema = z.strictObject({
  pass: z.boolean().describe('存在实质问题时不通过'),
  issues: z.array(z.string().trim().min(1)).describe('逐条指出哪句与哪条材料冲突及如何修正，通过时留空'),
  note: z.string().trim().min(1).describe('最关键的核对依据和结论')
})

export type Article = z.infer<typeof articleSchema>
export type EvidenceSource = Source & { id: string }

export function rules(task: 'select' | 'write' | 'review') {
  const shared = readFileSync('guidance/writing.md', 'utf8')
  return `本次写稿日期为 ${authorDate(new Date())}（北京时间）。\n\n${shared}\n\n${readFileSync(`prompts/${task}.md`, 'utf8')}`
}

// 这里只解析标记，不渲染 HTML。代码示例中的 <device-id> 等占位符应当保留。
const markdown = new MarkdownIt({ html: true })

function hasForbiddenMarkup(body: string) {
  const tokens = markdown.parse(body, {}).flatMap(token => token.children ?? [token])
  return tokens.some(token => token.type === 'image' || token.type.startsWith('html_')
    || (token.type === 'heading_open' && token.tag === 'h1'))
}

export function verify(article: Article, sources: EvidenceSource[]) {
  const copy = [
    article.title,
    article.summary,
    ...article.cover,
    article.body,
    article.figure?.title,
    ...(article.figure?.steps.flatMap(s => [s.label, s.detail]) ?? [])
  ].join('\n')
  const issues = staleTimeIssues(copy, sources, authorDate(new Date()))
  const slots = article.body.split('[[figure]]').length - 1
  if (slots !== Number(Boolean(article.figure)) || (slots && !/^\[\[figure\]\]$/m.test(article.body)))
    issues.push('图位必须与配图一一对应，单独成行')
  if (hasForbiddenMarkup(article.body))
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
  const verdict = await ask(call, rules('review'), { sources, article, extra }, reviewSchema)
  return {
    pass: verdict.pass && !problems.length && !verdict.issues.length,
    issues: [
      ...problems,
      ...verdict.issues
    ],
    note: verdict.note
  }
}
