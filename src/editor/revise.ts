import type { TextCaller } from '@ci-kit/roundtable'
import type { Assignment } from './write.ts'
import { z } from 'zod'
import { articleMarkdown } from '../render/markdown.ts'
import { figures, marker } from '../render/media.ts'
import { articleSchema, figureSchema, rules, validBranch } from './article.ts'
import { relevant } from './context.ts'
import { preferences } from './guidance.ts'
import { ask } from './model.ts'

// 仅在每条必改项都能明确定位时允许局部修改。跨段、代码、表格和补查任务走完整写稿。
export function locate(task: Assignment) {
  const { previous, review } = task
  if (!previous || !review || review.research || review.coreGap)
    return
  const issues = review.issues.filter(i => i.severity !== '建议')
  if (!issues.length)
    return
  const blocks = previous.body.split('\n\n')

  const plain = articleMarkdown().parse(previous.body, {}).filter(token =>
    token.type === 'inline' && token.level === 1 && token.map && token.map[1] - token.map[0] === 1)
  const diagrams = figures(previous)
  const shape: Record<string, z.ZodType> = {}
  for (const { target } of issues) {
    const key = target.trim()
    if (/^(?:标题|文章标题|title)$/.test(key)) {
      shape.title = articleSchema.shape.title
    }
    else if (/^(?:摘要|summary)$/.test(key)) {
      shape.summary = articleSchema.shape.summary
    }
    else if (/^(?:封面|封面标题|cover)$/.test(key)) {
      shape.cover = articleSchema.shape.cover
    }
    else {
      const diagram = key.match(/^(?:技术图|图)\s*(\d+)$/)
      if (diagram) {
        const index = Number(diagram[1]) - 1
        if (!diagrams[index])
          return
        shape[`diagram${index}`] = figureSchema.refine(f => f.kind !== 'branch' || validBranch(f))
        continue
      }
      if (key.length < 6 || previous.body.split(key).length !== 2)
        return
      const index = blocks.findIndex(block => block.includes(key))
      const block = blocks[index]
      if (!block || !plain.some(token => token.content === block) || block.includes('\n') || /^(?:[\s#>|]|[-*+] |\d+\. )|\[\[/.test(block))
        return
      shape[`paragraph${index}`] = z.string().trim().min(1).max(1200).refine(v => !v.includes('\n') && !v.match(marker))
    }
  }
  if (Object.keys(shape).length > 3)
    return
  return { shape, blocks, diagrams, issues }
}

export async function reviseParts(call: TextCaller, task: Assignment, scope: NonNullable<ReturnType<typeof locate>>) {
  const { blocks, diagrams, issues, shape } = scope
  const previous = task.previous!
  const patch = await ask(call, [
    rules('write'),
    preferences('metadata'),
    '只返回指定字段的修改后内容。paragraph 和 diagram 的数字为从零开始的段落与技术图序号，不改变原意、引用或图位。'
  ].join('\n'), {
    instruction: task.instruction,
    angle: task.angle,
    issues,
    sources: relevant(task.sources, issues.map(i => i.reason + i.fix).join(' '), 9000),
    title: previous.title,
    summary: previous.summary,
    cover: previous.cover,
    blocks,
    diagrams
  }, z.strictObject(shape))
  const next = articleSchema.strip().parse(previous)
  const updated = blocks.slice()
  const graphics = diagrams.slice()
  for (const key of Object.keys(shape)) {
    if (key.startsWith('paragraph'))
      updated[Number(key.slice(9))] = z.string().parse(patch[key])
    else if (key.startsWith('diagram'))
      graphics[Number(key.slice(7))] = figureSchema.parse(patch[key])
    else Object.assign(next, { [key]: patch[key] })
  }
  return articleSchema.parse({
    ...next,
    body: updated.join('\n\n'),
    figure: graphics[0] ?? null,
    moreFigures: graphics.length > 1
      ? graphics.slice(1)
      : undefined,
    changes: issues.map(i => `${i.number} 修订${i.target.slice(0, 80)}`)
  })
}
