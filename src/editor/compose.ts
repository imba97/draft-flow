import type { TextCaller } from '@ci-kit/roundtable'
import type { Article, EvidenceSource } from './article.ts'
import type { Line, Stage } from './desk.ts'
import type { Review } from './review.ts'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { collect, expand } from '../collect/online.ts'
import { articleSchema, excerpt, review, rules, savedArticleSchema } from './article.ts'
import { discuss } from './desk.ts'
import { ask } from './model.ts'
import { phases } from './review.ts'

export interface Options {
  topic?: string
  instruction?: string
  revise?: string
  roundtable?: boolean
}

export interface Session {
  out: string
  call: TextCaller
  log: (message: string) => void
}

export interface Meeting {
  title: string
  stage: Stage
  lines: Line[]
  status: string
}

export async function save(out: string, file: string, value: unknown) {
  await writeFile(join(out, file), `${JSON.stringify(value, null, 2)}\n`)
}

export const sourceList = z.array(z.object({
  id: z.string().regex(/^S\d+$/),
  url: z.url().startsWith('https://'),
  title: z.string(),
  body: z.string().min(1).max(6500),
  publishedOn: z.iso.date().optional()
})).min(1).max(4)

export function selectionSchema(count: number) {
  return z.strictObject({
    index: z.number().int().min(-1).max(count - 1).describe('候选编号，无合适题目时选 -1'),
    angle: z.string().describe('文章要讲的问题和切入角度'),
    reason: z.string().trim().min(1).describe('选中或放弃的原因')
  })
}

export async function compose(session: Session, options: Options) {
  const { out, call, log } = session
  const { topic, instruction, revise } = options
  const warnings: string[] = []
  const meetings: Meeting[] = []
  const roundDir = join(out, 'roundtable')
  await mkdir(roundDir, { recursive: true })

  async function meeting(stage: Stage, input: unknown) {
    if (options.roundtable === false)
      return []
    log(stage === 'material'
      ? '万事屋正在翻素材'
      : '万事屋正在读初稿')
    try {
      const result = await discuss(stage, input, roundDir, call)
      meetings.push(result)
      await save(roundDir, 'sessions.json', meetings)
      if (!result.lines.length)
        warnings.push(`圆桌 ${stage} 未收到有效发言`)
      log(`圆桌收到 ${result.lines.length} 条发言`)
      return result.lines
    }
    catch {
      warnings.push(`圆桌 ${stage} 暂不可用，本次跳过`)
      return []
    }
  }

  let sources: EvidenceSource[]
  let draft: Article
  let angle: string
  if (revise) {
    if (!instruction?.trim() || topic)
      throw new Error('修稿须提供 --instruction，不可同时指定 --topic')
    const dir = resolve(revise)
    draft = savedArticleSchema.parse(JSON.parse(await readFile(join(dir, 'article.json'), 'utf8')))
    sources = sourceList.parse(JSON.parse(await readFile(join(dir, 'sources.json'), 'utf8')))
    angle = draft.title
  }
  else {
    log(topic?.startsWith('https://github.com/')
      ? '正在读取指定 GitHub 仓库的 README'
      : '正在收集博客、项目索引和 GitHub 动态')
    const batch = await collect(topic)
    warnings.push(...batch.warnings)
    const list = batch.candidates.map(({ title, summary, blog, repo }, index) => ({
      index,
      title,
      summary,
      blog: blog?.url,
      publishedOn: blog?.publishedOn,
      repo
    }))
    await save(out, 'candidates.json', { counts: batch.counts, list, warnings })
    const opinions = await meeting('material', { list, instruction })
    log('编辑正在选择角度')
    const decision = await ask(call, rules('select'), { list, opinions, instruction }, selectionSchema(list.length))
    await save(out, 'selection.json', decision)
    if (decision.index === -1) {
      log(`本次没有合适的题目。${decision.reason}`)
      return
    }
    angle = decision.angle
    log(`核实来源并撰写初稿 · ${angle}`)
    sources = await expand(batch.candidates[decision.index]!, warnings)
    draft = await ask(call, rules('write'), { angle, instruction, sources }, articleSchema)
  }

  await save(out, 'sources.json', sources)
  let article = savedArticleSchema.parse(draft)
  await save(out, 'draft.json', article)
  const comments = await meeting('article', {
    article: draft,
    instruction,
    sources: sources.map(s => ({
      id: s.id,
      publishedOn: s.publishedOn,
      excerpt: s.body.slice(0, 1200)
    }))
  })
  const reviews: Review[] = []
  for (const [attempt, phase] of phases.entries()) {
    log(`第 ${attempt + 1} 轮 · ${phase}`)
    const previous = reviews.at(-1)
    const previousArticle = article
    let interrupted = false
    try {
      const revised = await ask(call, rules('write'), {
        sources,
        angle,
        instruction,
        previous: article,
        comments,
        review: previous
      }, articleSchema)
      article = savedArticleSchema.parse(revised)
      const { article: reviewed, ...result } = await review(call, article, sourceList.parse(sources), excerpt(article, comments), previous, previous && previousArticle, instruction)
      article = savedArticleSchema.parse(reviewed)
      reviews.push(result)
    }
    catch (error) {
      const reason = error instanceof Error
        ? error.message
        : '调用失败'
      interrupted = true
      warnings.push('本轮编辑或审核中断，已保留待核对的稿件，可使用 --revise 继续修稿。')
      reviews.push({
        hash: '',
        pass: false,
        round: attempt + 1,
        changes: article.changes,
        issues: [],
        resolved: [],
        coreGap: null,
        note: `本轮未完成，请人工复核。${reason}`
      })
    }
    await save(out, `article-round-${attempt + 1}.json`, article)
    await save(out, 'review.json', { warnings, reviews })
    await save(out, 'article.json', article)
    const result = reviews.at(-1)!
    if (interrupted)
      break
    const counts = ['阻断', '修订', '建议'].map(level => `${level} ${result.issues.filter(i => i.severity === level).length}`)
    log(result.coreGap
      ? '核心素材不足，提前结束'
      : counts.join('，'))
    if (result.pass || result.coreGap)
      break
  }
  return {
    article,
    sources,
    meetings,
    warnings,
    reviews
  }
}

export type Edition = NonNullable<Awaited<ReturnType<typeof compose>>>
