import type { TextCaller } from '@ci-kit/roundtable'
import type { Article, EvidenceSource } from './article.ts'
import type { Coverage } from './blocks.ts'
import type { Line } from './desk.ts'
import type { Review } from './review.ts'
import { z } from 'zod'
import { parts, reviewScope } from './blocks.ts'
import { ask } from './model.ts'
import { reviewSchema } from './review.ts'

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
  const refs = z.array(z.string().refine(id => keys.has(id), '仅使用有效的块编号或来源编号'))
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

  async function audit(call: TextCaller, rules: string, input: Record<string, unknown>) {
    const groups: string[][] = []
    for (let i = 0; i < requested.length; i += 22)
      groups.push(requested.slice(i, i + 22))
    // 分批只改变单次核对的工作量。整轮共用不可变稿件，全部成功才提交结果。
    async function inspect(ids: string[]) {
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
      const result = await ask(call, rules, {
        ...input,
        ...batch
      }, schemaFor(ids))
      if (groups.length > 1) {
        result.resolved = result.resolved.filter(({ id }) => {
          const prior = previous?.issues.find(i => i.id === id || i.number === id)
          return prior && (included.has(prior.target) || removed.includes(prior.target))
        })
      }
      return result
    }
    const batches = []
    for (let i = 0; i < groups.length; i += 4)
      batches.push(...await Promise.all(groups.slice(i, i + 4).map(inspect)))
    return {
      coverage: Object.fromEntries(batches.flatMap(b => Object.entries(b.coverage))),
      issues: batches.flatMap(b => b.issues),
      resolved: batches.flatMap(b => b.resolved),
      coreGap: batches.find(b => b.coreGap)?.coreGap ?? null,
      research: batches.map(b => b.research).filter(Boolean).join(' ') || undefined,
      note: batches.map(b => b.note).join('\n'),
      coverFeatureSource: batches[groups.findIndex(g => g.includes('coverFeature'))]?.coverFeatureSource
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
