import type { Figure } from './diagram-layout.ts'
import { createHash } from 'node:crypto'
import { architectureTemplates } from './architecture.ts'
import { branchTemplates } from './branch.ts'
import { comparisonTemplates } from './comparison.ts'
import { flowTemplates } from './flow.ts'

const templates = {
  branch: branchTemplates,
  flow: flowTemplates,
  architecture: architectureTemplates,
  comparison: comparisonTemplates
}

export type FlowTemplate = typeof flowTemplates[number]['name']
export type DiagramTemplate = typeof templates[keyof typeof templates][number]['name']

export function diagram(figure: Figure, preferred?: DiagramTemplate) {
  const candidates = templates[figure.kind]
  if (!candidates)
    throw new Error('没有可用的精确绘图工具')

  // 图题和步骤名相同且候选集不变时，重绘沿用同一版式。
  const choices = candidates.flatMap(({ name, render, reason }) => {
    const source = render(figure)
    return source
      ? [
          { name, svg: source, reason }
        ]
      : []
  })
  const seed = [
    figure.title,
    ...figure.steps.map(s => s.label)
  ].join('\n')
  const index = createHash('sha256').update(seed).digest()[0]! % choices.length
  return choices.find(c => c.name === preferred) ?? choices[index]!
}
