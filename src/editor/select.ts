import type { TextCaller } from '@ci-kit/roundtable'
import type { Options, Session } from './compose.ts'
import type { Line } from './desk.ts'
import type { journal } from './session.ts'
import { z } from 'zod'
import { expand } from '../collect/online.ts'
import { collectPhotos } from '../collect/photos.ts'
import { catalog } from '../collect/research.ts'
import { localCandidates } from '../collect/unused.ts'
import { rules } from './article.ts'
import { InvalidCheckpoint, sourceList } from './checkpoint.ts'
import { directions, guide } from './guidance.ts'
import { ask } from './model.ts'
import { save } from './session.ts'

export function selectionSchema(count: number) {
  return z.strictObject({
    direction: z.enum(directions.map(t => t.name)).optional().describe('最合适的选题模板名'),
    index: z.number().int().min(-1).max(count - 1).describe('候选编号，无合适题目时选 -1'),
    angle: z.string().describe('文章要讲的问题和切入角度'),
    reason: z.string().trim().min(1).describe('选中或放弃的原因')
  })
}

export async function select(session: Session, { topic, instruction }: Options, call: TextCaller, step: Awaited<ReturnType<typeof journal>>['step'], meeting: (stage: 'material', input: unknown) => Promise<Line[]>, warnings: string[]) {
  const { out, log } = session
  log('正在收集选题和公开资料')
  const batch = await step('candidates', async () => session.batch ?? localCandidates(topic))
  warnings.push(...batch.warnings)
  const list = batch.candidates.map(({ title, summary, blog, repo }, index) => ({
    index,
    title,
    summary,
    blog: blog?.url,
    publishedOn: blog?.publishedOn,
    repo
  }))
  await save(out, 'candidates.json', { counts: batch.counts, list, warnings })
  if (!list.length) {
    log('没有未写过的素材，停止创作')
    return
  }
  // 圆桌会为各席位多次发送上下文，长目录只交给选题编辑一次。
  const opinions = list.length <= 12
    ? await meeting('material', { list, instruction })
    : []
  log('编辑正在选择角度')
  const decision = await step('selection', () => ask(call, rules('select'), {
    list,
    opinions,
    instruction,
    directions
  }, selectionSchema(list.length)))
  await save(out, 'selection.json', decision)
  if (decision.index === -1) {
    log(`本次没有合适的题目。${decision.reason}`)
    return
  }
  const candidate = batch.candidates[decision.index]
  if (!candidate)
    throw new InvalidCheckpoint('selection')
  const angle = decision.angle
  const discussion = list.length > 12
    ? await meeting('material', {
        list: [list[decision.index]],
        angle,
        instruction
      })
    : []
  log(`核实来源 · ${angle}`)
  const template = guide(decision.direction ?? (candidate.blog ? '旧文章重新创作' : '新项目'))
  const sources = sourceList.parse(await step('sources', async () => {
    const entries = await expand(candidate, warnings)
    if (candidate.repo && !entries.some(s => s.url === candidate.repo))
      throw new Error('项目 README 缺失，暂缓写作，请恢复网络后续跑')
    return collectPhotos(entries, out, warnings)
  }))
  const repo = candidate.repo
  const files = repo
    ? await step('catalog', () => catalog(repo, warnings, angle))
    : undefined
  return {
    angle,
    template,
    sources,
    files,
    discussion
  }
}
