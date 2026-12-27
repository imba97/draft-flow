import { createHash } from 'node:crypto'
import { z } from 'zod'
import { photoSchema } from '../collect/photos.ts'
import { articleSchema, savedArticleSchema } from './article.ts'
import { coverageSchema } from './blocks.ts'
import { maxSources, outlineSchema } from './plan.ts'
import { reviewSchema } from './review.ts'

export const sourceList = z.array(z.object({
  id: z.string().regex(/^S\d+$/),
  url: z.url().startsWith('https://'),
  title: z.string(),
  body: z.string().min(1).max(6500),
  publishedOn: z.iso.date().optional(),
  photos: z.array(photoSchema).max(4).optional()
})).min(1).max(maxSources)

export class InvalidCheckpoint extends Error {
  constructor(stage: string) {
    super(`检查点版本、内容或格式无效 · ${stage}，请检查本地输出或重新开始任务`)
  }
}
const text = z.string().min(1)
const index = z.number().int().nonnegative()
const source = z.object({
  title: z.string(),
  url: z.url(),
  body: z.string()
})
const batch = z.object({
  candidates: z.array(z.object({
    id: text.optional(),
    title: text,
    summary: z.string(),
    repo: z.url().optional(),
    blog: source.optional(),
    readme: source.optional()
  })),
  warnings: z.array(z.string()),
  counts: z.object({ blogs: index, projects: index, repos: index }).optional()
})
export const savedCatalog = z.object({
  repo: text,
  revision: text,
  files: z.array(text)
})
export const savedOutline = outlineSchema.extend({
  target: z.tuple([index, index]),
  sufficient: z.boolean().optional(),
  omit: z.array(z.string()).optional()
})
const research = z.object({
  questions: z.array(text).min(1),
  selected: z.array(z.object({ index, file: text })),
  sources: sourceList
})
const review = reviewSchema.extend({
  article: savedArticleSchema,
  coverage: coverageSchema.optional(),
  issues: z.array(reviewSchema.shape.issues.element.extend({ number: text })),
  round: z.number().int().min(1).max(3),
  pass: z.boolean(),
  hash: text,
  changes: z.array(z.string())
})

function schema(stage: string) {
  switch (stage) {
    case 'candidates':
      return batch
    case 'selection':
      return z.object({
        index: z.number().int().min(-1),
        angle: z.string(),
        reason: text.optional(),
        direction: text.optional()
      })
    case 'catalog':
      return savedCatalog
    case 'sources':
      return sourceList
    case 'meeting-article':
    case 'meeting-material':
      return z.object({
        title: text,
        stage: z.literal(stage.slice(8)),
        status: text,
        lines: z.array(z.object({ name: text, content: text }))
      })
  }
  if (/^catalog-(?:gap|round-[1-3])$/.test(stage))
    return savedCatalog
  if (/^research(?:-gap|-round-[1-3])?$/.test(stage))
    return research
  if (/^outline(?:-retry|-focused)?$/.test(stage))
    return savedOutline
  if (/^(?:draft|edit-[1-3])-body$/.test(stage))
    return articleSchema.shape.body
  if (/^(?:draft|edit-[1-3])(?:-metadata|-local)?$/.test(stage))
    return savedArticleSchema
  if (/^edit-[1-3]-scope$/.test(stage)) {
    return z.strictObject({
      targets: z.array(text).min(1)
    })
  }
  if (/^review-[1-3]$/.test(stage))
    return review.refine(item => stage === `review-${item.round}`)
  throw new InvalidCheckpoint(stage)
}

function digest(stage: string, value: unknown) {
  return createHash('sha256').update(JSON.stringify([stage, value])).digest('hex')
}

export function checkpoint(stage: string, value: unknown) {
  if (!schema(stage).safeParse(value).success)
    throw new InvalidCheckpoint(stage)
  return {
    schemaVersion: 1,
    stage,
    value,
    digest: digest(stage, value)
  }
}

export function loadCheckpoint(stage: string, data: unknown) {
  // 旧目录没有封装，仍逐阶段检查结构。
  if (data && typeof data === 'object' && 'schemaVersion' in data) {
    const entry = z.object({
      schemaVersion: z.literal(1),
      stage: z.literal(stage),
      value: z.unknown(),
      digest: text
    }).safeParse(data)
    if (!entry.success || entry.data.digest !== digest(stage, entry.data.value))
      throw new InvalidCheckpoint(stage)
    data = entry.data.value
  }
  if (!schema(stage).safeParse(data).success)
    throw new InvalidCheckpoint(stage)
  return data
}
