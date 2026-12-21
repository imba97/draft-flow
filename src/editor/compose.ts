import type { TextCaller } from '@ci-kit/roundtable'
import type { Catalog } from '../collect/research.ts'
import type { Article, EvidenceSource } from './article.ts'
import type { Line, Stage } from './desk.ts'
import type { Outline } from './plan.ts'
import type { Review } from './review.ts'
import { existsSync } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { collect, expand } from '../collect/online.ts'
import { collectPhotos, photoSchema } from '../collect/photos.ts'
import { catalog } from '../collect/research.ts'
import { articleSchema, excerpt, review, rules, savedArticleSchema } from './article.ts'
import { discuss } from './desk.ts'
import { directions, guide } from './guidance.ts'
import { ask } from './model.ts'
import { maxSources, measure, outline, research } from './plan.ts'
import { confirmed, phases } from './review.ts'
import { locate, reviseParts } from './revise.ts'
import { journal, read, save } from './session.ts'
import { describe, writeBody } from './write.ts'

export class InsufficientMaterial extends Error {}

export interface Options {
  topic?: string
  instruction?: string
  revise?: string
  resume?: string
  roundtable?: boolean
}

export interface Session {
  out: string
  call: TextCaller
  log: (message: string) => void
  batch?: Awaited<ReturnType<typeof collect>>
  history?: { title: string, angle: string }[]
}

export interface Meeting {
  title: string
  stage: Stage
  lines: Line[]
  status: string
}

export { save } from './session.ts'

export const sourceList = z.array(z.object({
  id: z.string().regex(/^S\d+$/),
  url: z.url().startsWith('https://'),
  title: z.string(),
  body: z.string().min(1).max(6500),
  publishedOn: z.iso.date().optional(),
  photos: z.array(photoSchema).max(4).optional()
})).min(1).max(maxSources)

export function selectionSchema(count: number) {
  return z.strictObject({
    direction: z.enum(directions.map(t => t.name)).optional().describe('最合适的选题模板名'),
    index: z.number().int().min(-1).max(count - 1).describe('候选编号，无合适题目时选 -1'),
    angle: z.string().describe('文章要讲的问题和切入角度'),
    reason: z.string().trim().min(1).describe('选中或放弃的原因')
  })
}

export async function compose(session: Session, options: Options) {
  const { out, log } = session
  const { topic, instruction, revise } = options
  const warnings: string[] = []
  const { call, step, metrics } = await journal(out, session.call, log, warnings)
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
      const result = await step(`meeting-${stage}`, () => discuss(stage, input, roundDir, call))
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
  let files: Catalog | undefined
  let plan: Outline | undefined
  const reviews: Review[] = []
  let template: string | undefined
  const context = () => ({
    sources,
    angle,
    instruction,
    guide: template
  })

  async function investigate(name: string, gap?: string) {
    log(gap ? '按材料缺口补查资料' : '编辑正在研究问题、选择查证材料')
    const result = await step(name, () => research(call, context(), files, warnings, gap))
    sources = sourceList.parse(result.sources)
    await save(out, 'sources.json', sources)
    const { questions, selected } = result
    await save(out, `${name}.json`, { gap, questions, selected })
    log(`已收集 ${sources.length} 份资料 · ${questions.join(' ')}`)
    return questions
  }

  async function write(name: string, previous?: Article, comments?: Line[]) {
    const assignment = {
      ...context(),
      previous,
      comments,
      confirmed: confirmed(reviews),
      review: reviews.at(-1)
    }
    if (!plan) {
      // 兼容没有大纲的历史预览。
      return step(name, () => ask(call, rules('write'), assignment, articleSchema))
    }
    const task = { ...assignment, outline: plan }
    const scope = revise
      ? undefined
      : locate(task)
    if (scope) {
      log('只修订已定位的字段，随后复核完整稿件')
      return step(`${name}-local`, () => reviseParts(call, task, scope))
    }
    const body = await step(`${name}-body`, () => writeBody(call, task))
    log(`正文约 ${measure(body).words} 字，正在编排标题、配图和依据`)
    return step(`${name}-metadata`, () => describe(call, task, body))
  }

  if (revise) {
    if (!instruction?.trim() || topic)
      throw new Error('修稿须提供 --instruction，不可同时指定 --topic')
    const dir = resolve(revise)
    draft = savedArticleSchema.parse(await read(dir, 'article.json'))
    sources = sourceList.parse(await read(dir, 'sources.json'))
    angle = draft.title
    for (const photo of sources.flatMap(s => s.photos ?? [])) {
      await mkdir(join(out, 'images'), { recursive: true })
      const file = `images/${photo.id}.png`
      await copyFile(join(dir, file), join(out, file))
    }
    if (existsSync(join(dir, 'review.json'))) {
      const prior: Review[] = (await read(dir, 'review.json')).reviews
      for (const item of prior) {
        if (!item.hash)
          break
        reviews.push({ ...item, round: reviews.length + 1 })
      }
      if (reviews.length >= phases.length)
        throw new Error('该稿已完成三轮审核，不能通过修稿重置轮数')
    }
    if (existsSync(join(dir, 'outline.json')))
      plan = await read(dir, 'outline.json')
    if (existsSync(join(dir, 'catalog.json')))
      files = await read(dir, 'catalog.json')
  }
  else {
    log('正在收集选题和公开资料')
    const batch = await step('candidates', async () => session.batch ?? collect(topic))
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
    const decision = await step('selection', () => ask(call, rules('select'), {
      list,
      opinions,
      instruction,
      directions,
      history: session.history
    }, selectionSchema(list.length)))
    await save(out, 'selection.json', decision)
    if (decision.index === -1) {
      log(`本次没有合适的题目。${decision.reason}`)
      return
    }
    angle = decision.angle
    const candidate = batch.candidates[decision.index]!
    log(`核实来源 · ${angle}`)
    template = guide(decision.direction ?? (candidate.blog ? '旧文章重新创作' : '新项目'))
    sources = sourceList.parse(await step('sources', async () => {
      const entries = await expand(candidate, warnings)
      if (candidate.repo && !entries.some(s => s.url === candidate.repo))
        throw new Error('项目 README 缺失，暂缓写作，请恢复网络后续跑')
      return collectPhotos(entries, out, warnings)
    }))
    const repo = candidate.repo
    if (repo)
      files = await step('catalog', () => catalog(repo, warnings, angle))
    const questions = await investigate('research')
    plan = await step('outline', () => outline(call, context(), questions))
    if (plan.gap && files && sources.length < maxSources) {
      const before = sources.length
      const more = await investigate('research-gap', plan.gap)
      if (sources.length > before) {
        plan = await step('outline-retry', () => outline(call, context(), [
          ...questions,
          ...more
        ]))
      }
    }
    if (plan.gap) {
      log('复核核心材料，缩小无法核实的范围')
      const previousPlan = plan
      plan = await step('outline-focused', () => outline(call, context(), questions, previousPlan))
    }
    await save(out, 'outline.json', plan)
    if (plan.gap)
      throw new InsufficientMaterial(`材料不足，暂缓创作 · ${plan.gap}`)
    log(`${plan.genre} · 目标 ${plan.target.join('～')} 字 · ${plan.sections.length} 段大纲`)
    draft = await write('draft')
  }

  if (files)
    await save(out, 'catalog.json', files)
  if (plan)
    await save(out, 'outline.json', plan)
  await save(out, 'sources.json', sources)
  let article = savedArticleSchema.parse(draft)
  await save(out, 'draft.json', article)
  const comments = await meeting('article', {
    title: draft.title,
    instruction,
    excerpts: draft.body.split(/^## /m).filter(Boolean).map(s => s.slice(0, 145)).slice(0, 8),
    figure: draft.figure?.title
  })
  for (let attempt = reviews.length; attempt < phases.length; attempt++) {
    const phase = phases[attempt]
    log(`第 ${attempt + 1} 轮 · ${phase}`)
    const previous = reviews.at(-1)
    const previousArticle = article
    let interrupted = false
    try {
      const gap = previous?.research || previous?.coreGap || previous?.issues.find(i => i.reason.includes('明显低于'))?.reason
      if (gap && files && sources.length < maxSources)
        await investigate(`research-round-${attempt + 1}`, gap)
      if (revise || previous) {
        const revised = await write(`edit-${attempt + 1}`, article, comments)
        article = savedArticleSchema.parse(revised)
      }
      const { article: reviewed, ...result } = await step(`review-${attempt + 1}`, () =>
        review(call, article, sourceList.parse(sources), excerpt(article, comments), previous, previous && previousArticle, instruction, plan, previous ? undefined : comments, confirmed(reviews)))
      article = savedArticleSchema.parse(reviewed)
      reviews.push(result)
    }
    catch (error) {
      const reason = error instanceof Error
        ? error.message
        : '调用失败'
      interrupted = true
      warnings.push('本轮编辑或审核中断，已保留待核对的稿件，可使用 --resume 继续。')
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
    Object.assign(metrics, {
      sources: sources.length,
      draft: measure(draft.body),
      final: measure(article.body),
      completedReviews: reviews.filter(r => r.hash).length
    })
    await save(out, 'metrics.json', metrics)
    const result = reviews.at(-1)!
    if (interrupted)
      break
    const counts = ['阻断', '修订', '建议'].map(level => `${level} ${result.issues.filter(i => i.severity === level).length}`)
    const canResearch = Boolean(files && sources.length < maxSources && attempt + 1 < phases.length && result.research)
    log(result.coreGap && !canResearch
      ? '核心素材不足，提前结束'
      : counts.join('，'))
    if (result.pass || (result.coreGap && !canResearch))
      break
  }
  return {
    article,
    sources,
    meetings,
    plan,
    metrics,
    warnings,
    reviews
  }
}

export interface Edition {
  article: Article & { author: string }
  sources: EvidenceSource[]
  meetings: Meeting[]
  warnings: string[]
  reviews: Review[]
  plan?: Outline
  metrics?: { calls: number, elapsedMs: number, inputTokens: number, outputTokens: number }
}
