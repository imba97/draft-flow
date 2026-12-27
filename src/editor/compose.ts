import type { TextCaller } from '@ci-kit/roundtable'
import type { collect } from '../collect/online.ts'
import type { Catalog } from '../collect/research.ts'
import type { Article, EvidenceSource } from './article.ts'
import type { Line, Meeting } from './desk.ts'
import type { RetryOptions, Runtime } from './pipeline.ts'
import type { Outline } from './plan.ts'
import type { Review } from './review.ts'
import { catalog } from '../collect/research.ts'
import { articleSchema, excerpt, review, rules, savedArticleSchema } from './article.ts'
import { InvalidCheckpoint, sourceList } from './checkpoint.ts'
import { openDesk } from './desk.ts'
import { ask } from './model.ts'
import { InterruptedStep, runEditor } from './pipeline.ts'
import { maxSources, measure, outline, research } from './plan.ts'
import { restore } from './restore.ts'
import { confirmed, phases } from './review.ts'
import { locate, manualTargets, reviseParts } from './revise.ts'
import { scopeSummary } from './scope.ts'
import { select } from './select.ts'
import { journal, save } from './session.ts'
import { describe, writeBody } from './write.ts'

export class InsufficientMaterial extends Error {}

export interface Options extends RetryOptions {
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
}

export { sourceList } from './checkpoint.ts'
export type { Meeting } from './desk.ts'
export { selectionSchema } from './select.ts'
export { save } from './session.ts'

export function compose(session: Session, options: Options) {
  return runEditor(session.out, options, runtime => edit(session, options, runtime))
}

async function edit(session: Session, options: Options, runtime: Runtime) {
  const { out, log } = session
  const { topic, instruction, revise } = options
  const warnings: string[] = []
  const { call, step, metrics, hasStep } = await journal(out, session.call, log, warnings, runtime.stage)
  const { meetings, meeting } = await openDesk(out, call, step, log, warnings, options.roundtable)

  let sources: EvidenceSource[]
  let draft: Article
  let angle: string
  let files: Catalog | undefined
  let plan: Outline | undefined
  const reviews: Review[] = []
  let template: string | undefined
  let discussion: Line[] | undefined
  const context = () => ({
    sources,
    angle,
    instruction,
    guide: template,
    discussion
  })

  async function investigate(name: string, gap?: string) {
    log(gap ? '按材料缺口补查资料' : '编辑正在研究问题、选择查证材料')
    const refresh = name.replace('research-', 'catalog-')
    // 旧任务已完成补查却没有独立的目录检查点，不为它补发网络请求。
    if (gap && files?.revision === 'HEAD' && (!hasStep(name) || hasStep(refresh))) {
      const url = `https://github.com/${files.repo}`
      log('补查前重新读取仓库目录')
      files = await step(refresh, () => catalog(url, warnings, gap))
      await save(out, 'catalog.json', files)
    }
    const result = await step(name, () => research(call, context(), files, warnings, gap))
    sources = sourceList.parse(result.sources)
    await save(out, 'sources.json', sources)
    const { questions, selected } = result
    await save(out, `${name}.json`, { gap, questions, selected })
    log(`已收集 ${sources.length} 份资料 · ${questions.join(' ')}`)
    return questions
  }

  let manualRound = 0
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
    if (revise && instruction && previous && task.review?.coverage && reviews.length === manualRound) {
      const { targets } = await step(`${name}-scope`, () => manualTargets(call, task))
      task.review = {
        ...task.review,
        issues: [
          ...task.review.issues,
          ...targets.map((target, index) => ({
            number: `M${index + 1}`,
            id: `手动修订${index + 1}`,
            severity: '修订' as const,
            target,
            reason: '按作者要求修订',
            fix: instruction
          }))
        ]
      }
    }
    const scope = locate(task)
    if (scope) {
      log('只修订已定位的字段，随后核对改动及关联内容')
      return step(`${name}-local`, () => reviseParts(call, task, scope))
    }
    const body = await step(`${name}-body`, () => writeBody(call, task))
    log(`正文约 ${measure(body).words} 字，正在编排标题、配图和依据`)
    return step(`${name}-metadata`, () => describe(call, task, body))
  }

  if (revise) {
    if (!instruction?.trim() || topic)
      throw new Error('修稿须提供 --instruction，不可同时指定 --topic')
    const prior = await restore(revise, out)
    draft = prior.draft
    sources = prior.sources
    angle = draft.title
    files = prior.files
    plan = prior.plan
    reviews.push(...prior.reviews)
    manualRound = reviews.length
  }
  else {
    const selected = await select(session, options, call, step, meeting, warnings)
    if (!selected)
      return
    angle = selected.angle
    template = selected.template
    discussion = selected.discussion
    sources = selected.sources
    files = selected.files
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
        review(
          call,
          article,
          sourceList.parse(sources),
          excerpt(article, comments),
          previous,
          previous && previousArticle,
          instruction,
          plan,
          previous ? undefined : comments,
          confirmed(reviews),
          runtime.execution
        ))
      article = savedArticleSchema.parse(reviewed)
      reviews.push(result)
    }
    catch (error) {
      if (error instanceof InvalidCheckpoint)
        throw error
      const reason = error instanceof Error
        ? error.message
        : '调用失败'
      interrupted = true
      warnings.push(error instanceof InterruptedStep
        ? error.message
        : '本轮编辑或审核中断，已保留待核对的稿件，可使用 --resume 继续。')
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
    if (result.coverage) {
      log(scopeSummary(result.coverage))
      const open = result.issues.filter(i => previous?.issues.some(old => old.id === i.id)).length
      log(`新增 ${result.issues.length - open}，延续 ${open}，解决 ${result.resolved.length}`)
    }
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
