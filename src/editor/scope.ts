import type { Execution, Meter } from '@ci-kit/review'
import type { TextCaller } from '@ci-kit/roundtable'
import type { Article, EvidenceSource } from './article.ts'
import type { Coverage } from './blocks.ts'
import type { Line } from './desk.ts'
import type { Review } from './review.ts'
import { z } from 'zod'
import { auditBatches, batchSize } from './audit.ts'
import { parts, reviewScope } from './blocks.ts'
import { editorialSources } from './context.ts'
import { ask } from './model.ts'
import { reviewSchema } from './review.ts'
import { track } from './usage.ts'

export function prepareScope(article: Article, sources: EvidenceSource[], extra: Line[], previous?: Review, old?: Article) {
  const prior = previous?.coverage
  const { current, record } = reviewScope(article, sources, extra, prior)
  const { requested, removed, changed } = record
  const allowed = new Set(requested)
  const context = new Set<string>()
  const body = current.filter(b => b.start !== undefined)
  for (const [index, b] of body.entries()) {
    if (allowed.has(b.id)) {
      for (const neighbor of body.slice(Math.max(0, index - 1), index + 2))
        context.add(neighbor.id)
    }
  }
  for (const b of record.blocks) {
    if (allowed.has(b.id)) {
      for (const dep of b.dependencies)
        context.add(dep)
    }
  }
  const entries = (blocks: typeof current) => Object.fromEntries(blocks.map(b => [b.id, b.value]))
  const priorValues = old && parts(old, prior).filter(b => changed.includes(b.id) || removed.includes(b.id))
  const payload = {
    article: entries(current.filter(b => allowed.has(b.id))),
    readOnly: entries(current.filter(b => !allowed.has(b.id) && context.has(b.id))),
    previousArticle: priorValues && entries(priorValues),
    changed,
    removed,
    affected: record.affected,
    scope: requested
  }

  const keys = new Set(current.map(b => b.id).concat(sources.map(s => s.id)))
  // 每个块都有一份依赖数组，重复展开全部块编号会使长稿的工具参数按平方增长。
  const refs = z.array(z.string().refine(id => keys.has(id), '只能引用本稿存在的内容块或来源编号'))
  function schemaFor(ids: string[]) {
    const coverage = z.strictObject(Object.fromEntries(ids.map(id => [id, refs])))
      .describe('核实每个指定块后填写它直接依赖的来源及内容块编号。无依赖填空数组')
    return reviewSchema.extend({
      issues: z.array(reviewSchema.shape.issues.element.extend({
        target: z.enum(ids).describe('只能选本批送审的块编号。原句和具体风险写入 reason')
      })),
      coverage
    })
  }

  async function audit(call: TextCaller, rules: string, input: Record<string, unknown>, execution?: Execution) {
    async function inspect(ids: string[], record: Meter) {
      const included = new Set(ids)
      const batch = {
        ...payload,
        scope: ids,
        article: entries(current.filter(b => included.has(b.id))),
        readOnly: {
          ...payload.readOnly,
          ...entries(current.filter(b => allowed.has(b.id) && !included.has(b.id)))
        }
      }
      const result = await ask(track(call, record), rules, {
        ...input,
        sources: editorialSources(sources),
        ...batch
      }, schemaFor(ids), { repairFields: true })
      if (requested.length > batchSize) {
        result.resolved = result.resolved.filter(({ id }) => {
          const prior = previous?.issues.find(i => i.id === id || i.number === id)
          return prior && (included.has(prior.target) || removed.includes(prior.target))
        })
      }
      return result
    }
    const round = (previous?.round ?? 0) + 1
    const batches = await auditBatches(payload.article, round, { rules, input, payload }, inspect, execution)
    return {
      coverage: Object.fromEntries(batches.flatMap(b => Object.entries(b.coverage))),
      issues: batches.flatMap(b => b.issues),
      resolved: batches.flatMap(b => b.resolved),
      coreGap: batches.find(b => b.coreGap)?.coreGap ?? null,
      research: batches.map(b => b.research).filter(Boolean).join(' ') || undefined,
      note: batches.map(b => b.note).join('\n'),
      coverFeatureSource: batches.find(b => Object.hasOwn(b.coverage, 'coverFeature'))?.coverFeatureSource
    }
  }

  function finish(report: Review, links: Record<string, string[]>, omitted: boolean) {
    const active = (id: string) => !(omitted && id === 'coverFeature')
    const checked = Object.keys(links).filter(active)
    record.blocks = record.blocks.filter(b => active(b.id))
    record.checked = checked
    record.unchecked = requested.filter(id => active(id) && !checked.includes(id))
    record.reused = record.reused.filter(active)
    for (const b of record.blocks) {
      if (checked.includes(b.id)) {
        const input = current.find(c => c.id === b.id)!
        const refs = links[b.id]!
        b.sources = Array.from(new Set(input.sources.concat(refs.filter(id => id in record.versions))))
        b.dependencies = Array.from(new Set(input.dependencies.concat(refs.filter(id =>
          id !== b.id && active(id) && !(id in record.versions)))))
        b.round = report.round
      }
      b.issues = report.issues.filter(i => i.target === b.id && i.severity !== '建议').map(i => i.number)
    }
    if (record.unchecked.length)
      report.pass = false
    report.coverage = record
    return report
  }
  return {
    payload,
    schemaFor,
    audit,
    record,
    current,
    finish
  }
}

export function scopeSummary(scope: Coverage) {
  return `实际修改 ${scope.changed.length}，删除 ${scope.removed.length}，关联复核 ${scope.affected.length}，本轮核对 ${scope.checked.length}，复用 ${scope.reused.length}，未审 ${scope.unchecked.length}`
}
