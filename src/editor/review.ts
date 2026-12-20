import { z } from 'zod'

export const phases = ['全面审核', '修订复核', '最终核对'] as const
const text = z.string().trim().min(1)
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
  issues: z.array(issueSchema.extend({
    id: id.refine(value => !value.startsWith('校验-'), '程序校验由代码生成，不要重复报告')
  })).describe('仍存在的问题，同一根因只报一次'),
  resolved: z.array(resolutionSchema).describe('已核实解决或撤销的上轮问题，首轮留空'),
  coreGap: z.string().trim().min(1).nullable().describe('仅当现有材料完全无法支撑选题且无法通过删改解决时写明缺口，否则填 null'),
  note: text.describe('最关键的核对依据和结论')
})

type Verdict = z.infer<typeof reviewSchema>
type Issue = Verdict['issues'][number]
export type Review = Omit<Verdict, 'issues'> & {
  issues: (Issue & { number: string })[]
  hash: string
  pass: boolean
  round: number
  changes: string[]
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

function passes(round: number, issues: Issue[]) {
  return !issues.some(i => i.severity === '阻断' || (round < phases.length && i.severity === '修订'))
}

export function assess(verdict: Verdict, previous: Review | undefined, checks: Issue[], hash: string, changes: string[]): Review {
  const round = (previous?.round ?? 0) + 1
  const prior = previous?.issues ?? []
  const canonicalId = (key: string) => prior.find(i => i.number === key)?.id ?? key
  const reported = verdict.issues.map(issue => ({
    ...issue,
    id: canonicalId(issue.id)
  }))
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
    ...checks,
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
  // 旧版报告必须没有任何未处理项。
  if (last.round === undefined)
    return Array.isArray(last.issues) && last.issues.length === 0
  const result = z.array(issueSchema.extend({ number: text })).safeParse(last.issues)
  return last.round === reviews.length && last.coreGap === null && result.success && passes(last.round, result.data)
}
