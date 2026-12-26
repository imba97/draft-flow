import type { TextCaller } from '@ci-kit/roundtable'
import type { Assignment } from './write.ts'
import { z } from 'zod'
import { figures, marker } from '../render/media.ts'
import { articleSchema, figureSchema, rules, validBranch } from './article.ts'
import { parts, patchBody } from './blocks.ts'
import { preferences } from './guidance.ts'
import { ask } from './model.ts'
import { passages } from './write.ts'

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
  const quotes = passages(task.sources)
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
      shape[name] = figureSchema.refine(f => f.kind !== 'branch' || validBranch(f))
    }
    else if (name.startsWith('evidence')) {
      shape[name] = z.strictObject({
        claim: articleSchema.shape.evidence.element.shape.claim,
        index: z.number().int().min(0).max(quotes.length - 1)
      })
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

export async function reviseParts(call: TextCaller, task: Assignment, scope: NonNullable<ReturnType<typeof locate>>) {
  const { blocks, issues, shape, quotes } = scope
  const previous = task.previous!
  const patch = await ask(call, [
    rules('write'),
    preferences('metadata'),
    '只修订授权字段，其他内容只作上下文。按问题编号逐项核对，避免扩大改动。依据只用给出的 quotes 编号。'
  ].join('\n'), {
    instruction: task.instruction,
    angle: task.angle,
    confirmed: task.confirmed,
    issues,
    sources: task.sources,
    quotes: Object.keys(shape).some(k => k.startsWith('evidence'))
      ? quotes
      : undefined,
    blocks: Object.fromEntries(blocks.map(b => [b.id, b.value]))
  }, z.strictObject(shape))
  const next = articleSchema.strip().parse(previous)
  const graphics = figures(previous)
  for (const key of Object.keys(shape)) {
    if (key.startsWith('paragraph'))
      continue
    if (key.startsWith('diagram')) {
      graphics[Number(key.slice(7))] = figureSchema.parse(patch[key])
    }
    else if (key.startsWith('evidence')) {
      const { index, claim } = patch[key] as { index: number, claim: string }
      next.evidence[Number(key.slice(8))] = { claim, ...quotes[index]! }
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
