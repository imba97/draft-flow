import type { TextCaller } from '@ci-kit/roundtable'
import type { Source } from '../collect/sources.ts'
import type { Line } from './desk.ts'
import type { Outline } from './plan.ts'
import type { Review } from './review.ts'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import MarkdownIt from 'markdown-it'
import { z } from 'zod'
import { authorDate, staleTimeIssues } from '../dates.ts'
import { safe } from '../public.ts'
import { listStructure } from '../render/lists.ts'
import { renderMarkdown } from '../render/markdown.ts'
import { figures, marker } from '../render/media.ts'
import { preferences } from './guidance.ts'
import { ask } from './model.ts'
import { measure, shortfall } from './plan.ts'
import { assess, phases, reviewSchema } from './review.ts'

const short = (size: number) => z.string().trim().min(1).max(size)
const sourceId = z.string().regex(/^S\d+$/)
export const titleLimit = 32

export const figureSchema = z.strictObject({
  kind: z.enum([
    'flow',
    'architecture',
    'comparison',
    'branch'
  ]).describe('顺序步骤、单向模块依赖、并列对比或多输入输出'),
  inputs: z.number().int().min(1).max(3).optional().describe('仅 branch 必填。steps 前几项是并列输入，随后一项是处理节点，剩余项是输出，输入和输出各 1 到 3 项'),
  title: short(24).describe('图的标题'),
  steps: z.array(z.strictObject({
    label: short(18).describe('节点名称'),
    detail: short(30).describe('用十几个字说明动作或区别，最多 30 个字符，长网址留在正文里')
  })).min(2).max(6),
  sources: z.array(sourceId).min(1).describe('支持图中关系的材料编号')
})

export const articleSchema = z.strictObject({
  title: short(titleLimit).regex(/^[^：:]+$/, '标题不使用冒号').describe('最多 32 字符，不使用冒号。写清主要场景和省去的麻烦，不能用操作顺序或单项功能代替核心用途'),
  summary: short(120).describe('用一句话交代具体用法或想法，不重复标题或预告文章结构'),
  // 工具参数用同构数组，解析后给渲染器固定长度的元组。
  cover: z.array(short(12).regex(/^[^：:]+$/, '封面标题不使用冒号')).length(2).pipe(z.tuple([
    z.string(),
    z.string()
  ])).describe('封面两行各最多 12 字符，独立表达核心问题或解决后的变化。可搭配项目名，保留关键使用场景，不用次要功能凑数'),
  coverFeature: short(10).optional().catch(undefined).describe('可选小字。用 4 到 8 字概括有原文依据的客观特性，不要求逐字摘录，无法确认就省略'),
  body: z.string().trim().min(100).max(6000).describe('Markdown 正文。配图时用空行隔开单独一行的 [[figure]]'),
  figure: figureSchema.nullable().describe('正文配图方案，无需配图时为 null'),
  moreFigures: z.array(figureSchema).min(1).max(2).optional(),
  evidence: z.array(z.strictObject({
    claim: short(180).describe('文中的具体论断'),
    source: sourceId.describe('来源编号，如 S1'),
    quote: short(120).min(6).describe('逐字复制对应来源中连续的 6 到 120 个字符，建议选取 15 到 60 字符的短语。英文也按字符计数，不翻译、不拼接、不加省略号')
  })).min(2).max(12).describe('覆盖关键论断、命令和图中关系的证据'),
  aside: z.array(z.number().int().nonnegative()).min(2).max(3).optional().describe('可选彩蛋，使用本次 comments 中从零开始的连续发言序号，没有彩蛋就省略'),
  changes: z.array(short(240)).default([]).describe('修订时记录具体改动，初稿留空')
})

// 署名由程序统一设置，旧版稿件可以没有 author。
export const articleAuthor = 'imba久期BOT'
export const savedArticleSchema = articleSchema.extend({
  // 保留读取旧稿的能力，修订输出和投递都执行新上限。
  title: short(40),
  cover: z.tuple([
    short(12),
    short(12)
  ]),
  coverFeature: short(10).optional(),
  author: z.literal(articleAuthor).default(articleAuthor)
})

export type Article = z.infer<typeof articleSchema>
export type EvidenceSource = Source & { id: string }

export function rules(task: 'select' | 'write' | 'review') {
  const shared = readFileSync('content-hub/writing/rules.md', 'utf8')
  const profile = preferences(task === 'write'
    ? 'body'
    : task)
  return `本次写稿日期为 ${authorDate(new Date())}（北京时间）。\n\n${profile}\n\n${shared}\n\n${readFileSync(`content-hub/prompts/${task}.md`, 'utf8')}`
}

// 这里只解析标记，不渲染 HTML。代码示例中的 <device-id> 等占位符应当保留。
const markdown = new MarkdownIt({ html: true })

function hasForbiddenMarkup(body: string) {
  const tokens = markdown.parse(body, {}).flatMap(token => token.children ?? [token])
  return tokens.some(token => token.type === 'image' || token.type.startsWith('html_')
    || (token.type === 'heading_open' && token.tag === 'h1'))
}

// 只拦截明确的套话。原文的语气、举例是否自然等由独立审核结合上下文判断。
function wordingIssues(article: Article, extra: Line[]) {
  const issues: string[] = []
  function check(field: string, value: string) {
    const text = value.replace(/[\s*`_~]/g, '')
    const phrases = text.match(/卡在了?哪(?:儿|里)?|先别(?:急着)?猜|怎么做|接住|谁来接|哪一个|那一句|补(?:了|上了?)?硬边界|补齐能力|收紧边界|打通链路|最让人意外的|你是否也遇到过|看到这里你可能会问|这篇文章将带你/g)
    if (phrases) {
      const hits = Array.from(new Set(phrases)).join('”“')
      issues.push(`${field}去掉套话“${hits}”，改写成具体对象和操作，或删掉这句话`)
    }
  }
  check('标题', article.title)
  check('封面', article.cover.join(''))
  if (article.coverFeature)
    check('封面小字', article.coverFeature)
  check('摘要', article.summary)
  check('正文', article.body)
  for (const heading of article.body.match(/^#{2,4} .+$/gm) ?? []) {
    if (/替你做哪|看懂差异|值得一提的设计|先看边界|一文看懂|到底能做什么|讲清楚/.test(heading))
      issues.push(`把小标题「${heading}」改为具体的操作或技术名词`)
  }
  for (const fig of figures(article)) {
    check('图题', fig.title)
    for (const step of fig.steps) {
      check('图中节点', step.label)
      check('图中说明', step.detail)
    }
  }
  for (const line of extra)
    check('彩蛋', line.content)
  return issues
}

export function validBranch(figure: NonNullable<Article['figure']>) {
  const n = figure.inputs ?? 0
  const outputs = figure.steps.length - n - 1
  return n >= 1 && n <= 3 && outputs >= 1 && outputs <= 3 && figure.steps.length >= 4
}

export function layoutIssue(body: string, sources: EvidenceSource[]) {
  const slots: string[] = body.match(marker) ?? []
  const photos = slots.filter(s => s !== '[[figure]]')
  const available = sources.flatMap(s => s.photos?.map(p => `[[photo:${p.id}]]`) ?? [])
  const blocks = markdown.parse(body, {}).filter(t => t.type === 'inline' && t.level === 1 && slots.includes(t.content))
  if (blocks.length !== slots.length || /\[\[(?:figure|photo)/.test(body.replace(marker, '')))
    return '图位必须独占一段，前后空行。删除图位下方的字符图、箭头和图注'
  if (new Set(photos).size !== photos.length || photos.some(s => !available.includes(s)))
    return '原图编号不存在或重复，请只用材料提供的编号且每张至多一次'
  if (slots.length - photos.length > 3)
    return '技术图最多三张'
  try {
    listStructure(renderMarkdown(body))
  }
  catch {
    return '列表有空项，请补全内容或移除空编号'
  }
}

export function blockingIssues(article: Article, sources: EvidenceSource[], extra: Line[] = []) {
  const copy = [
    article.title,
    article.summary,
    ...article.cover,
    article.coverFeature,
    article.body,
    ...figures(article).flatMap(f => [
      f.title,
      ...f.steps.flatMap(s => [s.label, s.detail])
    ])
  ].join('\n')
  const issues = staleTimeIssues(copy, sources, authorDate(new Date()))
  const cover = [...article.cover, article.coverFeature].join('').replace(/[\s\p{P}]/gu, '')
  if (/记录开发也?记录折腾|imba97devnotes/i.test(cover))
    issues.push('封面删除固定口号和栏目名，只保留本篇主题、用途和特性')
  if ([...article.title].length > titleLimit)
    issues.push(`文章标题不能超过 ${titleLimit} 个字符，保留主要问题并精简措辞`)
  const layout = layoutIssue(article.body, sources)
  if (layout)
    issues.push(layout)
  if ((article.body.match(/\[\[figure\]\]/g)?.length ?? 0) !== figures(article).length || (!article.figure && article.moreFigures))
    issues.push('图位必须与配图一一对应')
  if (figures(article).some(f => f.kind === 'branch' && !validBranch(f)))
    issues.push('分支图需要 1～3 个输入、一个处理节点和 1～3 个输出，至少四项')
  if (hasForbiddenMarkup(article.body))
    issues.push('删除外部图片、HTML 或重复的一级标题')
  if (!safe(JSON.stringify([article, extra])))
    issues.push('移除可能的凭据')

  const ids = new Map(sources.map(s => [s.id, s.body]))
  for (const id of figures(article).flatMap(f => f.sources)) {
    if (!ids.has(id))
      issues.push(`图示引用的 ${id} 不存在`)
  }
  for (const e of article.evidence) {
    if (!ids.get(e.source)?.includes(e.quote))
      issues.push(`${e.source} 中找不到逐字引文「${e.quote}」，重新选取原文连续短句`)
  }
  return issues
}

export function verify(article: Article, sources: EvidenceSource[], extra: Line[] = []) {
  return [
    ...blockingIssues(article, sources, extra),
    ...wordingIssues(article, extra)
  ]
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

export function reviewedHash(article: Article, sources: EvidenceSource[], extra: Line[]) {
  const data = JSON.stringify([
    savedArticleSchema.parse(article),
    sources,
    extra
  ])
  return createHash('sha256').update(data).digest('hex')
}

export async function review(call: TextCaller, article: Article, sources: EvidenceSource[], extra: Line[], previous?: Review, previousArticle?: Article, instruction?: string, outline?: Outline, comments?: Line[], confirmed?: Review['resolved']) {
  const round = (previous?.round ?? 0) + 1
  const check = (reason: string, severity: '阻断' | '修订', index: number) => ({
    id: previous?.issues.find(i => i.id.startsWith('校验-') && i.reason === reason)?.id ?? `校验-${round}-${severity}-${index + 1}`,
    severity,
    target: '程序校验',
    reason,
    fix: '按照校验提示修正'
  })
  const main = { ...article }
  delete main.coverFeature
  const blockers = blockingIssues(main, sources, extra)
  const checks = [
    ...Array.from(new Set(blockers)).map((reason, i) => check(reason, '阻断', i)),
    ...Array.from(new Set(wordingIssues(main, extra))).map((reason, i) => check(reason, '修订', i))
  ]
  const shortage = outline && shortfall(main.body, outline)
  if (shortage) {
    checks.push(check(shortage, measure(main.body).words < 500
      ? '阻断'
      : '修订', checks.length))
  }
  const verdict = await ask(call, rules('review'), {
    round,
    phase: phases[round - 1],
    outline: outline && {
      genre: outline.genre,
      target: outline.target,
      sections: outline.sections.map(s => s.focus)
    },
    comments: comments?.slice(0, 6),
    confirmed,
    length: measure(main.body),
    instruction,
    sources,
    article,
    extra,
    checks,
    previous: previous && {
      round: previous.round,
      issues: previous.issues,
      note: previous.note,
      coreGap: previous.coreGap
    },
    previousArticle: previousArticle && Object.fromEntries(Object.entries(previousArticle).filter(([key, value]) =>
      JSON.stringify(value) !== JSON.stringify(article[key as keyof Article])))
  }, reviewSchema)
  const featureOnly = (target: string) => /^(?:coverFeature|封面小字)(?:$|[\s“「：:（(])/i.test(target)
  const omit = article.coverFeature && (
    !sources.some(s => s.id === verdict.coverFeatureSource)
    || verdict.issues.some(i => featureOnly(i.target))
    || blockingIssues(article, sources, extra).some(reason => !blockers.includes(reason))
    || wordingIssues(article, extra).some(reason => reason.startsWith('封面小字'))
  )
  const reviewed = omit ? main : article
  if (omit) {
    verdict.issues = verdict.issues.filter(i => !featureOnly(i.target))
    verdict.coverFeatureSource = null
  }
  const changes = omit
    ? [...article.changes, '自动省略未通过核实的封面小字']
    : article.changes
  return {
    article: reviewed,
    ...assess(verdict, previous, checks, reviewedHash(reviewed, sources, extra), changes)
  }
}
