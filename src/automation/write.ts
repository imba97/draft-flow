import { mkdir } from 'node:fs/promises'
import process from 'node:process'
import { sourceKeys } from '../collect/unused.ts'
import { authorDate } from '../dates.ts'
import { compose, InsufficientMaterial } from '../editor/compose.ts'
import { createModel } from '../editor/model.ts'
import { meter, read, save } from '../editor/session.ts'
import { render } from '../render/preview.ts'
import { prepareDraft } from '../wechat/draft.ts'
import { hash, nextId } from './data.ts'
import { creationNotes } from './release.ts'
import { report } from './summary.ts'
import { dir, out, plan, route } from './task.ts'
import { choices, link, version } from './topics.ts'

export async function write() {
  const task = await plan()
  const { book, candidates, explicit } = task
  const call = createModel()
  async function topicStep<T>(name: string, run: (model: typeof call) => Promise<T>) {
    const usage = {
      calls: 0,
      failedCalls: 0,
      inputTokens: 0,
      outputTokens: 0
    }
    try {
      return await run(meter(call, usage))
    }
    finally {
      report(name, '调用', usage.calls, '失败', usage.failedCalls, 'Token 输入', usage.inputTokens, '输出', usage.outputTokens)
    }
  }
  const done = async (step: string) => {
    await save(dir, 'plan.json', task)
    await route(step)
  }
  const options = await topicStep('匹配', ai => choices(ai, book, candidates, explicit))
  if (!options.length) {
    if (explicit)
      throw new Error('指定选题无素材')
    return done('save')
  }
  report('本次可选素材', options.length, '本次最多创作 1 篇')
  await mkdir(out, { recursive: true })
  const input = {
    out,
    call,
    log: (message: string) => {
      if (/^(?:新增 \d+，延续 \d+，解决 \d+$|实际修改 \d+，删除 \d+，关联复核 \d+，本轮核对 \d+，复用 \d+，未审 \d+$|第 \d 轮 · |正文约 \d+ 字|阻断 \d+，修订 \d+，建议 \d+$)/.test(message))
        report(message)
    },
    batch: {
      candidates: options.map(o => o.c),
      warnings: [],
      counts: { blogs: 0, projects: 0, repos: 0 }
    }
  }
  const config = { roundtable: process.env.DRAFT_ROUNDTABLE !== 'false', instruction: process.env.DRAFT_INSTRUCTION?.trim() || undefined }
  let edition
  let insufficient = false
  try {
    edition = await compose(input, config)
  }
  catch (error) {
    if (!(error instanceof InsufficientMaterial))
      throw error
    insufficient = true
  }
  if (edition && !edition.reviews.at(-1)?.hash) {
    report('复用检查点，重试未完成的阶段')
    edition = await compose(input, config)
  }
  if (!edition && !insufficient)
    return done('save')
  const verdict = edition?.reviews.at(-1)
  if (edition && !verdict?.hash)
    throw new Error('审核中断')
  const selected = await read(out, 'selection.json')
  const { c, t, original } = options[selected.index]!
  if (!edition || !verdict?.pass) {
    if (t) {
      t.status = 'failed'
      const material = original ?? c
      t.failedSource = {
        url: link(material),
        version: version(material)
      }
      t.feedback = insufficient || verdict?.coreGap
        ? '核心材料不足，补充原始文档或实际用例后再核实。'
        : '审核未通过，核实事实、配图和操作依据。'
      report(t.id, t.feedback, '等待相关素材更新')
    }
    else {
      report('本轮创作未通过，不保存 AI 选题')
    }
    return done('rejected')
  }
  await render(edition, out)
  const draft = await prepareDraft(out)
  const title = draft.copy.article.title
  book.state.pending = {
    run: task.run,
    sha: process.env.GITHUB_SHA,
    signature: hash(null),
    article: {
      id: nextId(book.state.written, 'DF'),
      topicId: t?.id,
      title,
      project: c.repo?.split('/').at(-1) ?? c.id,
      angle: selected.angle,
      draftedAt: authorDate(new Date()),
      sources: sourceKeys(c)
    }
  }
  report('入稿编号', book.state.pending.article.id, '圆桌发言', edition.meetings.flatMap(m => m.lines).length, '条')
  task.notes = creationNotes(edition, {
    model: process.env.AI_TEXT_MODEL,
    reason: selected.reason,
    draft: (await read(out, 'draft.json')).body,
    roundtable: config.roundtable
  })
  const { metrics } = edition
  for (const stage of metrics.stages) {
    if (stage.calls)
      report(stage.name, '调用', stage.calls, '耗时秒', Math.round(stage.duration / 1000), 'Token 输入', stage.inputTokens ?? '未记录', '输出', stage.outputTokens ?? '未记录')
  }
  report('审核通过，轮数', edition.reviews.length, '正文配图', draft.images.length, '已统计 Token', metrics.inputTokens + metrics.outputTokens)
  return done('upload')
}
