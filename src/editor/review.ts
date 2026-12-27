import type { Coverage } from './blocks.ts'
import { z } from 'zod'
import { coverageSchema } from './blocks.ts'

export const phases = ['全面审核', '修订复核', '最终核对'] as const
const text = z.string().trim().min(1)
// 显式保留空字符串边界，让 Zod 输出 工具接口支持的 anyOf 而非多值 type。
const nullableText = z.string().trim().min(0).nullable()
const id = text.max(80).describe('用简短且唯一的根因名称作 ID，例如“分配建议写成亲历”。同一问题跨轮复用原 ID')
const severity = z.enum(['建议', '修订', '阻断'])

const issueSchema = z.strictObject({
  id,
  severity,
  target: text.describe('原句、图中关系或具体位置'),
  reason: text.describe('可核对的依据或具体风险。推翻旧建议必须解释新增依据或风险'),
  fix: text.describe('最小改法，能删去多余说法时优先删去')
})

const resolutionSchema = z.strictObject({
  id,
  reason: text.describe('根据本轮稿件说明原问题已如何解决，或给出撤销原判的依据')
})

export const reviewSchema = z.strictObject({
  issues: z.array(issueSchema).describe('同一块内同一根因只报一次。与 checks 重复时沿用对应校验 ID，不要另起 ID'),
  resolved: z.array(resolutionSchema).describe('已核实解决或撤销的上轮问题，首轮留空'),
  coverFeatureSource: nullableText.optional().describe('支持封面小字的原文编号，如 S1。无小字、无法核实或不适合时填 null，自动省略小字'),
  coreGap: nullableText.transform(value => !value || /^(?:无|没有|无缺口|无核心素材缺口|无核心缺口|无缺失|不适用|none|null|n\/?a)[。.!！]?$/i.test(value)
    ? null
    : value).describe('仅当现有材料完全无法支撑选题且无法通过删改解决时写明缺口，否则填 null'),
  research: nullableText.transform(value => !value?.trim() || /^(?:无|无需补查|不需要|none|null)$/i.test(value.trim())
    ? undefined
    : value.trim()).optional().describe('需要回到仓库补查的关键问题，没有则省略'),
  note: text.describe('最关键的核对依据和结论')
})

type Verdict = z.infer<typeof reviewSchema>
type Issue = Verdict['issues'][number]
export type Review = Omit<Verdict, 'issues'> & {
  issues: (Issue & { number: string })[]
  coverage?: Coverage
  hash: string
  pass: boolean
  round: number
  changes: string[]
}

export function confirmed(reviews: Review[]) {
  const facts = new Map<string, string>()
  for (const report of reviews) {
    for (const issue of report.issues)
      facts.delete(issue.id)
    for (const { id, reason } of report.resolved) {
      if (!id.startsWith('校验-'))
        facts.set(id, reason)
    }
  }
  return Array.from(facts, ([id, reason]) => ({ id, reason }))
}

function normalize(value: string) {
  return value.replace(/[\s“”「」。，、‘’`]/g, '')
}

function mergeIssues(issues: Issue[]) {
  const merged: Issue[] = []
  for (const issue of issues) {
    const match = merged.find(old => old.id === issue.id
      || (normalize(old.target) === normalize(issue.target)
        && (normalize(old.fix) === normalize(issue.fix) || normalize(old.reason) === normalize(issue.reason))))
    if (!match)
      merged.push({ ...issue })
    else if (severity.options.indexOf(issue.severity) > severity.options.indexOf(match.severity))
      Object.assign(match, issue, { id: match.id })
  }
  return merged
}

function repeatedCheck(issue: Issue, check: Issue) {
  if (check.target !== issue.target && check.target !== '程序校验')
    return false
  const reason = normalize(check.reason)
  const report = normalize(issue.reason)
  if (issue.id === check.id || report.includes(reason) || issue.reason.includes(check.id))
    return true
  // 引文可直接定位到原文和错误片段，不能只按来源合并不同引文。
  const quote = check.reason.match(/^(S\d+) 中找不到逐字引文「(.+)」，重新选取/s)
  if (!quote)
    return false
  const text = normalize(issue.target + issue.reason)
  return text.includes(quote[1]!) && text.includes(normalize(quote[2]!)) && /逐字|原文中找不到|引文不/.test(report)
}

export function passes(round: number, issues: Issue[]) {
  return !issues.some(i => i.severity === '阻断' || (round < phases.length && i.severity === '修订'))
}

export function assess(verdict: Verdict, previous: Review | undefined, checks: Issue[], hash: string, changes: string[]): Review {
  const round = (previous?.round ?? 0) + 1
  const prior = previous?.issues ?? []
  const canonicalId = (key: string) => prior.find(i => i.number === key)?.id ?? key
  const program = checks.map(check => ({ ...check }))
  if (verdict.research && round < phases.length && !verdict.issues.some(i => i.severity !== '建议')) {
    program.push({
      id: '校验-补查资料',
      target: '补查资料',
      severity: '修订',
      reason: verdict.research,
      fix: '补查后重新核实正文'
    })
  }
  const reported: Issue[] = []
  for (const issue of verdict.issues) {
    const recurring = prior.find(i => !i.id.startsWith('校验-') && i.target === issue.target
      && (normalize(i.reason) === normalize(issue.reason) || normalize(i.fix) === normalize(issue.fix)))
    const key = recurring?.id ?? canonicalId(issue.id)
    const check = program.find(c => repeatedCheck({ ...issue, id: key }, c))
    if (check) {
      if (severity.options.indexOf(issue.severity) > severity.options.indexOf(check.severity))
        check.severity = issue.severity
      continue
    }
    // 同一错误可能同时出现在摘要和正文；两个位置都要进入修订范围。
    const collision = [
      ...prior,
      ...reported
    ].some(i => i.id === key && i.target !== issue.target)
    const name = key.startsWith('校验-')
      ? `模型-${key}`
      : key
    const id = collision
      ? `${name.slice(0, 56)}-${issue.target.slice(0, 22)}`
      : name
    reported.push({ ...issue, id })
  }
  const resolved: Verdict['resolved'] = []
  for (const issue of prior) {
    if (issue.id.startsWith('校验-')) {
      if (!checks.some(i => i.id === issue.id))
        resolved.push({ id: issue.id, reason: '程序复检已通过' })
      continue
    }
    const resolution = verdict.resolved.find(r => canonicalId(r.id) === issue.id)
    if (resolution && !reported.some(i => i.id === issue.id))
      resolved.push({ id: issue.id, reason: resolution.reason })
  }
  // 程序校验每轮重算。上轮模型提出的必改项不能因为复审漏报就消失。
  const pending = prior.filter(i => i.severity !== '建议' && !i.id.startsWith('校验-')
    && !resolved.some(r => r.id === i.id))
  const issues = [
    ...program,
    ...mergeIssues([
      ...reported,
      ...pending
    ])
  ].map((issue, index) => ({
    ...issue,
    number: prior.find(i => i.id === issue.id)?.number ?? `R${round}-${index + 1}`
  }))
  return {
    ...verdict,
    hash,
    round,
    changes,
    issues,
    resolved,
    pass: !verdict.coreGap && passes(round, issues)
  }
}

export function approved(reviews: unknown) {
  if (!Array.isArray(reviews) || !reviews.length || reviews.length > phases.length)
    return false
  const last = reviews.at(-1)
  if (last?.pass !== true)
    return false
  if (last.coverage) {
    const data = coverageSchema.safeParse(last.coverage)
    if (!data.success || data.data.unchecked.length || !data.data.blocks.length
      || data.data.blocks.some(b => !b.round || b.round > last.round || (!data.data.checked.includes(b.id) && !data.data.reused.includes(b.id)))) {
      return false
    }
  }
  // 旧版报告必须没有任何未处理项。
  if (last.round === undefined)
    return Array.isArray(last.issues) && last.issues.length === 0
  const result = z.array(issueSchema.extend({ number: text })).safeParse(last.issues)
  return last.round === reviews.length && last.coreGap === null && result.success && passes(last.round, result.data)
}
