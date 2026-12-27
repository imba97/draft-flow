import type { TextCaller } from '@ci-kit/roundtable'
import type { Assignment } from './write.ts'
import { z } from 'zod'
import { figures, marker } from '../render/media.ts'
import { articleSchema, figureSchema, rules } from './article.ts'
import { parts, patchBody } from './blocks.ts'
import { editorialSources } from './context.ts'
import { preferences } from './guidance.ts'
import { diagramSchema } from './illustrations.ts'
import { ask } from './model.ts'
import { evidenceSchema, quoteBook } from './quotes.ts'

const aliases: Record<string, string> = {
  文章标题: 'title',
  标题: 'title',
  摘要: 'summary',
  封面: 'cover',
  封面标题: 'cover'
}

export function locate(task: Assignment) {
  const { previous, review } = task
  if (!previous || !review || review.coreGap)
    return
  const issues = review.issues.filter(i => i.severity !== '建议')
  if (!issues.length)
    return
  const blocks = parts(previous, review.coverage)
  const shape: Record<string, z.ZodType> = {}
  const claim = evidenceSchema.shape.claim.min(6).describe('逐字摘取修订后稿件中需要证明的一句或一个完整分句。不能摘自旧依据、审稿意见或来源，不要改写')
  const { quotes, choice } = quoteBook(task.sources, claim)
  for (const { target } of issues) {
    const key = target.trim()
    const diagram = key.match(/^(?:技术图|图)\s*(\d+)$/)
    const id = diagram
      ? `diagram${Number(diagram[1]) - 1}`
      : aliases[key] ?? key
    let block = blocks.find(b => b.id === id)
    // 旧稿尚无块编号，只在普通段落中按唯一原句定位。
    if (!block && key.length >= 6 && previous.body.split(key).length === 2)
      block = blocks.find(b => b.kind === 'paragraph' && String(b.value).includes(key))
    if (!block)
      return
    const name = block.id
    if (block.start !== undefined) {
      if (String(block.value).match(marker))
        return
      shape[name] = z.string().trim().max(6000).refine(v => !v.match(marker)).describe(`该块为 ${block.kind}。只返回本块 Markdown，保留必要的标记和缩进；冗余内容可用空串删除`)
    }
    else if (name.startsWith('diagram')) {
      shape[name] = diagramSchema(task.sources)
    }
    else if (name.startsWith('evidence')) {
      shape[name] = choice
    }
    else if (name === 'aside') {
      shape[name] = z.literal(false).describe('移除有问题的彩蛋')
    }
    else if (name === 'title' || name === 'summary' || name === 'cover') {
      shape[name] = articleSchema.shape[name]
    }
    else {
      return
    }
  }
  return { shape, blocks, issues, quotes }
}

// 作者手动修改已审核稿时先确定授权范围，旧预览没有覆盖记录则重新全审。
export async function manualTargets(call: TextCaller, task: Assignment) {
  const blocks = parts(task.previous!, task.review?.coverage)
  const ids = blocks.map(b => b.id)
  return ask(call, '根据作者的修改要求选出需要改动的最少内容块。只改标题时不要选正文。确实需要重新组织整篇文章或增删技术图才选全文。', {
    instruction: task.instruction,
    blocks: Object.fromEntries(blocks.map(b => [b.id, b.value]))
  }, z.strictObject({
    targets: z.array(z.enum([...ids, '全文'])).min(1)
  }))
}

// 引文是来源中的原话，局部修订后的主张也必须能在本轮可见稿件中定位。
function revisionSchema({ shape, blocks }: NonNullable<ReturnType<typeof locate>>) {
  const keys = Object.keys(shape).filter(id => id.startsWith('evidence'))
  return z.strictObject(shape).superRefine((patch, ctx) => {
    if (!keys.length)
      return
    const text = blocks.flatMap(({ id, value }) => {
      if (id.startsWith('evidence') || id === 'aside')
        return []
      const updated = patch[id] ?? value
      if (typeof updated === 'string')
        return [updated]
      if (id === 'cover' && Array.isArray(updated))
        return updated.map(String)
      if (id.startsWith('diagram')) {
        const diagram = figureSchema.parse(updated)
        return [
          diagram.title,
          ...diagram.steps.flatMap(s => [s.label, s.detail])
        ]
      }
      return []
    })
    for (const key of keys) {
      const entry = evidenceSchema.safeParse(patch[key])
      if (entry.success && !text.some(t => t.includes(entry.data.claim))) {
        ctx.addIssue({
          code: 'custom',
          path: [key, 'claim'],
          message: '请直接复制修订后正文、标题、摘要、封面或图中的连续原话，不可引用已删去的表述'
        })
      }
    }
  })
}

export async function reviseParts(call: TextCaller, task: Assignment, scope: NonNullable<ReturnType<typeof locate>>) {
  const { blocks, issues, shape, quotes } = scope
  const previous = task.previous!
  const citing = Object.keys(shape).some(k => k.startsWith('evidence'))
  const patch = await ask(call, [
    rules('write'),
    preferences('metadata'),
    '只修订授权字段，其他内容只作上下文。按问题编号逐项核对，避免扩大改动。依据只用 quotes 的显式 ID。逐字核对引文，原句跨段时连选相邻 ID。claim 必须逐字复制 blocks 里本轮实际保留的正文或图文原句。选不到完整依据就只选原句中可独立核实的分句，不要自行概括。不得重新引入 confirmed 中已纠正的断言。'
  ].join('\n'), {
    instruction: task.instruction,
    angle: task.angle,
    confirmed: task.confirmed,
    issues,
    sources: editorialSources(task.sources, !citing),
    quotes: citing
      ? quotes
      : undefined,
    blocks: Object.fromEntries(blocks.map(b => [b.id, b.value]))
  }, revisionSchema(scope), { repairFields: true })
  const next = articleSchema.strip().parse(previous)
  const graphics = figures(previous)
  for (const key of Object.keys(shape)) {
    if (key.startsWith('paragraph'))
      continue
    if (key.startsWith('diagram')) {
      graphics[Number(key.slice(7))] = figureSchema.parse(patch[key])
    }
    else if (key.startsWith('evidence')) {
      next.evidence[Number(key.slice(8))] = evidenceSchema.parse(patch[key])
    }
    else if (key === 'aside') {
      delete next.aside
    }
    else {
      Object.assign(next, { [key]: patch[key] })
    }
  }
  return articleSchema.parse({
    ...next,
    body: patchBody(previous.body, blocks, patch),
    figure: graphics[0] ?? null,
    moreFigures: graphics.length > 1
      ? graphics.slice(1)
      : undefined,
    changes: issues.map(i => `${i.number} 修订${i.target.slice(0, 80)}`)
  })
}
