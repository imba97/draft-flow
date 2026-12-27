import type { TextCaller } from '@ci-kit/roundtable'
import type { Catalog } from '../collect/research.ts'
import type { EvidenceSource } from './article.ts'
import { readFileSync } from 'node:fs'
import MarkdownIt from 'markdown-it'
import { z } from 'zod'
import lengths from '../../content-hub/writing/lengths.json' with { type: 'json' }
import { sourceReason } from '../collect/online.ts'
import { supplement } from '../collect/research.ts'
import { marker } from '../render/media.ts'
import { relevant } from './context.ts'
import { preferences, standards } from './guidance.ts'
import { ask } from './model.ts'

const md = new MarkdownIt()
export const maxSources = 10

export function measure(body: string) {
  const text = md.parse(body.replace(marker, ''), {})
    .flatMap(t => t.children ?? [])
    .filter(t => t.type === 'text' || t.type === 'code_inline')
    .map(t => t.content)
    .join(' ')
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0
  const latin = text.match(/[a-z0-9]+(?:[._-][a-z0-9]+)*/gi)?.length ?? 0
  return { han, words: han + latin, characters: text.replace(/\s/g, '').length }
}

export const outlineSchema = z.strictObject({
  genre: z.enum(Object.keys(lengths) as (keyof typeof lengths)[]),
  gap: z.string().trim(),
  example: z.strictObject({
    input: z.string().trim().min(1).max(240),
    result: z.string().trim().min(1).max(240)
  }).optional().describe('工具或软件介绍选择一组可核实机制的示意输入和对应的具体输出。感悟等无须示例时省略'),
  omit: z.array(z.string()).optional().describe('列出与这条使用路径无关的分支、平台、配置和实现细节，不省略影响结果的前提'),
  sections: z.array(z.strictObject({
    focus: z.string().trim().min(1),
    sources: z.array(z.string().regex(/^S\d+$/)).min(1),
    words: z.number().int().min(1)
  })).max(12)
})

export type Outline = z.infer<typeof outlineSchema> & { target: number[] }

export interface Context {
  guide?: string
  discussion?: { name: string, content: string }[]
  angle: string
  sources: EvidenceSource[]
  instruction?: string
}

function prompt(name: string) {
  return readFileSync(`content-hub/prompts/${name}.md`, 'utf8')
}

export async function research(call: TextCaller, context: Context, catalog: Catalog | undefined, warnings: string[], gap?: string) {
  const files = (catalog?.files ?? []).map((file, index) => ({ index, file })).filter(({ file }) => !context.sources.some(s => s.title === file))
  const plan = await ask(call, prompt('research'), {
    ...context,
    sources: relevant(context.sources, gap || context.angle, 5400),
    files,
    gap
  }, z.strictObject({
    questions: z.array(z.string().min(1)).min(1).max(4),
    indices: z.array(z.number().int()).max(3).describe('选取 files 中的 index，没有需要查阅的文件则为 []')
  }))
  const selected = files.filter(f => plan.indices.includes(f.index)).slice(0, maxSources - context.sources.length)
  const additions = await Promise.all(selected.map(async ({ index, file }) => {
    try {
      const entry = await supplement(catalog!, index)
      if (entry.body)
        return entry
      warnings.push(`没有读到补充资料 ${file}（清理后无有效正文）`)
    }
    catch (error) {
      warnings.push(`没有读到补充资料 ${file}（${sourceReason(error)}）`)
    }
  }))
  const sources = [...context.sources]
  for (const item of additions) {
    if (item && !sources.some(s => s.url === item.url))
      sources.push({ id: `S${sources.length + 1}`, ...item })
  }
  return { ...plan, sources, selected }
}

export async function outline(call: TextCaller, context: Context, questions: string[], previousPlan?: Outline): Promise<Outline> {
  const section = outlineSchema.shape.sections.element.extend({
    sources: z.array(z.enum(context.sources.map(s => s.id))).min(1)
  })
  const base = outlineSchema.extend({
    sections: z.array(section).max(12)
  })
  const schema = previousPlan
    ? base.extend({
        sufficient: z.boolean().describe('现有资料能否支撑聚焦后的主题'),
        omit: z.array(z.string()).describe('没有证实且不影响主题的旁支，写作时不要提及')
      })
    : base
  const plan = await ask(call, [
    preferences('outline'),
    standards(),
    prompt('outline')
  ].join('\n'), {
    ...context,
    sources: relevant(context.sources, [context.angle, ...questions].join(' '), 10500),
    questions,
    lengths,
    previousPlan
  }, schema)
  if ('sufficient' in plan) {
    plan.gap = plan.sufficient
      ? ''
      : (plan.gap || '核心材料仍有缺口')
  }
  const target = lengths[plan.genre]
  const unknown = plan.sections.some(s => s.sources.some(id => !context.sources.some(source => source.id === id)))
  const thin = context.sources.reduce((sum, s) => sum + s.body.replace(/\s/g, '').length, 0) < 400
  if (!plan.gap && (thin || unknown || !plan.sections.length))
    plan.gap = thin ? '只有简短素材，请补充实际用法和项目细节' : '大纲缺少可核实的依据'
  const budget = plan.sections.reduce((sum, item) => sum + item.words, 0)
  if (budget && (budget < target[0]! || budget > target[1]!)) {
    const scale = Math.max(target[0]!, Math.min(target[1]!, budget)) / budget
    for (const section of plan.sections)
      section.words = Math.round(section.words * scale)
  }
  return { ...plan, target }
}

export function shortfall(body: string, plan: Outline) {
  const { words } = measure(body)
  const min = plan.target[0]!
  if (words >= min * 0.8)
    return
  return `正文约 ${words} 字，明显低于${plan.genre}目标 ${plan.target.join('～')} 字。对照大纲补充有来源的实例、使用步骤或设计细节，不要重复凑字。`
}
