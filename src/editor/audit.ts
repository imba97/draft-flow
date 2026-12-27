import type { Execution, Meter, Report } from '@ci-kit/review'
import type { z } from 'zod'
import type { reviewSchema } from './review.ts'
import { createHash } from 'node:crypto'
import { createSnapshot, defineReview } from '@ci-kit/review'
import { passes } from './review.ts'

export const batchSize = 22

type Verdict = z.output<typeof reviewSchema>
type Batch = Verdict & { coverage: Record<string, string[]> }

export async function auditBatches(
  article: Record<string, unknown>,
  round: number,
  context: unknown,
  inspect: (ids: string[], record: Meter) => Promise<Batch>,
  execution?: Execution
) {
  // 包括只读上下文、来源、指令和规则，防止恢复时混用不同输入的批次。
  const version = createHash('sha256').update(JSON.stringify(context)).digest('hex')
  const snapshot = createSnapshot({
    blocks: Object.entries(article).map(([id, value]) => ({
      id,
      kind: 'article',
      value: JSON.parse(JSON.stringify(value))
    }))
  })
  const reviewer = defineReview({
    concurrency: 4,
    reviewers: [
      {
        id: 'editor',
        version,
        rules: [
          { id: 'audit', version: '1', scope: 'block' }
        ],
        batchSize,
        async run({ tasks }, record) {
          const { coverage, issues, ...summary } = await inspect(tasks.map(t => t.target), record)
          // 块保存各自的问题和依据，整批的结论只保存一次。
          return tasks.map(({ target, rule }, i) => ({
            target,
            rule,
            evidence: coverage[target],
            result: {
              issues: issues.filter(issue => issue.target === target),
              ...i === 0 && {
                summary: JSON.parse(JSON.stringify(summary))
              }
            }
          }))
        }
      }
    ],
    policy: {
      version: '1',
      decide({ checked }) {
        const batches = collect(checked)
        if (batches.some(b => b.research || b.coreGap))
          return { status: 'research' }
        return {
          status: passes(round, batches.flatMap(b => b.issues))
            ? 'passed'
            : 'revise'
        }
      }
    }
  })
  // 这里只表示分批核对完成。成稿还要经过全文校验和项目的 assess。
  const report = await reviewer.run({ snapshot, round, execution })
  if (report.status === 'failed' || report.status === 'incomplete' || report.unchecked.length)
    throw new Error('未完成全部送审块的核对')
  return collect(report.checked)
}

function collect(checked: Report['checked']) {
  const batches: Batch[] = []
  for (const { target, check } of checked) {
    const { summary, issues } = check.result as { summary?: Omit<Verdict, 'issues'>, issues: Verdict['issues'] }
    if (summary)
      batches.push({ ...summary, issues: [], coverage: {} })
    const batch = batches.at(-1)!
    batch.issues.push(...issues)
    batch.coverage[target] = check.evidence as string[]
  }
  return batches
}
