import type { Topic } from './data.ts'
import { mkdir } from 'node:fs/promises'
import process from 'node:process'
import { publicSources } from '../collect/research.ts'
import { authorDate } from '../dates.ts'
import { compose, InsufficientMaterial } from '../editor/compose.ts'
import { createModel } from '../editor/model.ts'
import { meter, read, save } from '../editor/session.ts'
import { figures } from '../render/media.ts'
import { render } from '../render/preview.ts'
import { prepareDraft } from '../wechat/draft.ts'
import { hash, nextId } from './data.ts'
import { creationNotes } from './release.ts'
import { report } from './summary.ts'
import { dir, out, plan, route } from './task.ts'
import { changed, choices, discover, evaluation, history, link, organize, version } from './topics.ts'

export async function write() {
  const task = await plan()
  const { book, candidates, mode, explicit } = task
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
  if (mode === 'organize') {
    await topicStep('整理', ai => organize(ai, book))
    return done('save')
  }
  if (!explicit) {
    const count = book.topics.length
    report('素材变动', changed(book, candidates).length)
    await topicStep('挖掘', ai => discover(ai, book, candidates))
    report('新增选题', book.topics.length - count)
  }
  if (mode === 'discover')
    return done('save')
  const options = await topicStep('匹配', ai => choices(ai, book, candidates, explicit))
  if (!options.length) {
    if (explicit)
      throw new Error('指定选题无素材')
    book.state.evaluated = evaluation(book)
    return done('save')
  }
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
    },
    history: history(book, options.map(o => o.c))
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
  if (!edition && !insufficient) {
    book.state.evaluated = evaluation(book)
    return done('save')
  }
  const verdict = edition?.reviews.at(-1)
  if (edition && !verdict?.hash)
    throw new Error('审核中断')
  const selected = await read(out, 'selection.json')
  const { c, t, original } = options[selected.index]!
  let target: Topic
  if (t) {
    target = t
  }
  else {
    target = {
      id: nextId(book.topics, 'TP'),
      title: c.title,
      angle: selected.angle,
      link: link(c),
      source: 'ai',
      status: 'pending',
      version: version(c),
      issueNumbers: []
    }
    book.topics.push(target)
  }
  if (!edition || !verdict?.pass) {
    target.status = 'failed'
    const material = original ?? c
    target.failedSource = {
      url: link(material),
      version: version(material)
    }
    target.feedback = insufficient || verdict?.coreGap
      ? '核心材料不足，补充原始文档或实际用例后再核实。'
      : verdict?.issues.some(i => /图|箭头|^diagram/.test(i.target))
        ? '配图未通过核对，检查图中各步骤与原文的对应关系。'
        : '仍有阻断项，按末轮审核范围核实事实、操作和来源。'
    report(target.id, target.feedback, '等待相关素材更新')
    return done('rejected')
  }
  await render(edition, out)
  const draft = await prepareDraft(out)
  const title = draft.copy.article.title
  if (book.articles.some(a => a.title === title))
    throw new Error('台账已有同名稿件')
  book.state.pending = {
    run: task.run,
    sha: process.env.GITHUB_SHA,
    signature: hash(null),
    article: {
      id: nextId(book.articles, 'DF'),
      topicId: target.id,
      title,
      project: c.repo?.split('/').at(-1) ?? c.id,
      angle: selected.angle,
      summary: edition.article.summary.replace(/\s+/g, ' '),
      highlights: figures(edition.article).map(f => f.title.replace(/\s+/g, ' ')),
      draftedAt: authorDate(new Date()),
      links: publicSources(draft.copy.sources).map(s => s.url)
    }
  }
  report('选题', target.id, '圆桌发言', edition.meetings.flatMap(m => m.lines).length, '条')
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
