import type { Candidate } from '../collect/sources.ts'
import type { Book, Topic } from './data.ts'
import type { Store } from './repo.ts'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { collect } from '../collect/online.ts'
import { publicSources } from '../collect/research.ts'
import { authorDate } from '../dates.ts'
import { compose, InsufficientMaterial } from '../editor/compose.ts'
import { createModel } from '../editor/model.ts'
import { meter, read, save } from '../editor/session.ts'
import { figures } from '../render/media.ts'
import { render } from '../render/preview.ts'
import { wechat } from '../wechat/api.ts'
import { prepareDraft, submitDraft, uploadDraft } from '../wechat/draft.ts'
import { newsSignature } from '../wechat/signature.ts'
import { withTunnel } from '../wechat/tunnel.ts'
import { hash, loadBook, nextId, persist } from './data.ts'
import { configurationError, reconcile, settle } from './delivery.ts'
import { syncIssues } from './issues.ts'
import { creationNotes, findRelease, releaseRecord, rememberRelease } from './release.ts'
import { withStore } from './repo.ts'
import { report } from './summary.ts'

import { changed, choices, discover, evaluation, history, link, organize, pool, version } from './topics.ts'

const dir = '.state'
const out = `${dir}/draft`
const modeSchema = z.enum([
  'create',
  'issues',
  'discover',
  'organize',
  'resume',
  'release',
  'confirm-empty',
  'init'
])
type Mode = z.infer<typeof modeSchema>
interface Plan {
  mode: Mode
  run: string
  book: Book
  before: string
  explicit: boolean
  candidates: Candidate[]
  notes?: string
}
const route = async (step: string) => writeFile(`${dir}/next`, step)
const snapshot = (store: Store) => hash([...store.files].sort(([a], [b]) => a.localeCompare(b)))
const plan = async (): Promise<Plan> => read(dir, 'plan.json')

export function nextStep(book: Book, mode: Mode, run: string, scheduled: boolean, explicit: boolean, candidates: Candidate[]) {
  const { state } = book
  if (mode === 'resume')
    return state.pending ? 'recover' : 'resume'
  if (mode === 'organize') {
    return pool(book).length && state.organized !== evaluation(book)
      ? 'write'
      : 'done'
  }
  if (mode === 'discover') {
    return changed(book, candidates).length
      ? 'write'
      : 'done'
  }
  if (state.pending)
    return 'recover'
  if (state.lastRun === run || (scheduled && state.paused))
    return 'done'
  if (explicit || changed(book, candidates).length || (pool(book).length && state.evaluated !== evaluation(book)))
    return 'check'
  return 'done'
}

async function prepare(store: Store) {
  await mkdir(dir, { recursive: true })
  const run = z.string().regex(/^\d+$/).parse(process.env.GITHUB_RUN_ID)
  const mode = modeSchema.parse(process.env.DRAFT_MODE)
  const book = loadBook(store)
  const topic = process.env.DRAFT_TOPIC?.trim()
  const scheduled = process.env.GITHUB_EVENT_NAME === 'schedule'
  report('任务', mode, '运行编号', run)
  if (mode === 'release' || (mode === 'create' && (book.state.lastRun === run || findRelease(book, run)))) {
    const prior = findRelease(book, mode === 'release'
      ? topic ?? ''
      : run)
    if (!prior && mode === 'release')
      throw new Error('找不到可补发的创作记录')
    if (prior)
      await save(dir, 'release.json', prior)
    return route('done')
  }
  if (mode === 'confirm-empty') {
    const pending = book.state.pending
    if (scheduled || !pending || topic !== `${pending.article.id}/${pending.run}`)
      throw new Error('待核对编号不匹配')
  }
  if (mode === 'init' || mode === 'issues') {
    if (mode === 'init')
      persist(store, book, 'chore: initialize draft flow records')
    else report('已核对的开放 Issue 数量', await syncIssues(store, book))
    return route('done')
  }
  const explicit = Boolean(topic)
  let candidates: Candidate[] = []
  if (mode === 'discover' || (mode === 'create' && !book.state.pending && book.state.lastRun !== run && !(scheduled && book.state.paused))) {
    const result = await collect(topic || undefined, true)
    candidates = result.candidates
    // 外部 Issue 链接不在个人动态里，失败时仍要能检测 README 更新。
    if (!explicit) {
      const failed = new Set(book.topics.filter(t => t.status === 'failed').map(t => t.failedSource?.url ?? t.link))
      for (const url of failed) {
        if (!url?.startsWith('https://github.com/') || candidates.some(c => link(c) === url))
          continue
        try {
          candidates.push(...(await collect(url)).candidates)
        }
        catch {
          report('关联仓库暂不可读，保留上次版本')
        }
      }
    }
    report('公开素材', candidates.length, '来源警告', result.warnings.length)
  }
  const step = mode === 'confirm-empty'
    ? mode
    : nextStep(book, mode, run, scheduled, explicit, candidates)
  if (step === 'done')
    report('跳过本次任务，无需调用 AI')
  await save(dir, 'plan.json', {
    mode,
    run,
    book,
    before: snapshot(store),
    explicit,
    candidates
  })
  await route(step)
}

async function write() {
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
      if (/^(?:第 \d 轮 · |正文约 \d+ 字|阻断 \d+，修订 \d+，建议 \d+$)/.test(message))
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
      : verdict?.issues.some(i => /图|箭头/.test(i.target))
        ? '配图未通过核对，检查图中各步骤与原文的对应关系。'
        : '关键事实未通过审核，补查版本、前提和操作步骤。'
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

async function sync(store: Store, action: string) {
  const task = await plan()
  if (task.before !== snapshot(store))
    throw new Error('远程台账已变化，停止并重新核对')
  if (action === 'reserve' && !task.book.state.pending?.mediaVerified)
    throw new Error('缺少素材校验值')
  persist(store, task.book, action === 'reserve'
    ? 'chore: reserve draft delivery'
    : 'chore: update topic pool')
  if (action === 'reserve') {
    task.before = snapshot(store)
    await save(dir, 'plan.json', task)
    return route('deliver')
  }
  return route(action === 'rejected'
    ? 'blocked'
    : 'done')
}

async function wx(action: string) {
  const task = await plan()
  const { book } = task
  const urls: string[] = []
  let result = 'failed'
  let permanent = false
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      result = await withTunnel(async (agent) => {
        const api = await wechat(agent)
        const pending = book.state.pending
        if (action === 'confirm-empty') {
          if (!pending || await api.find(pending.article.title))
            throw new Error('无法确认草稿不存在')
          return 'absent'
        }
        if (action === 'upload' && pending) {
          const news = await uploadDraft(api, await prepareDraft(out), out, urls)
          await save(dir, 'news.json', news)
          pending.signature = newsSignature(news)
          pending.mediaVerified = true
          await save(dir, 'plan.json', task)
          return 'uploaded'
        }
        if (action === 'deliver' && pending?.mediaVerified) {
          const news = await read(dir, 'news.json')
          if (newsSignature(news) !== pending.signature)
            throw new Error('待投递内容已变化')
          if (await api.find(news.title))
            return 'unknown'
          await submitDraft(api, news, out)
          return 'verified'
        }
        if (action === 'recover') {
          return await reconcile(api, book.state.pending!)
            ? 'verified'
            : 'unknown'
        }
        if (action !== 'check' && action !== 'resume')
          throw new Error('无效投递状态')
        await api.find('')
        return action === 'resume'
          ? 'resume'
          : 'checked'
      })
      break
    }
    catch (error) {
      if (action === 'confirm-empty')
        throw error
      permanent = configurationError(error)
      if (action === 'recover' || existsSync(`${out}/wechat.json`)) {
        result = 'unknown'
        break
      }
      if (permanent || attempt === 1)
        break
      await sleep(5000)
    }
  }
  report('微信阶段', action, result)
  if (result === 'uploaded')
    return route('reserve')
  if (action === 'upload') {
    delete book.state.pending
    await save(dir, 'plan.json', task)
  }
  if (result === 'unknown')
    report('请核对草稿箱，禁止重发。确认缺稿后可用 confirm-empty', book.state.pending?.article.id, book.state.pending?.run)
  if (result === 'checked')
    return route('write')
  await save(dir, 'outcome.json', { result, permanent })
  return route('settle')
}

async function finish(store: Store) {
  const task = await plan()
  const book = loadBook(store)
  const { result, permanent } = await read(dir, 'outcome.json')
  if (hash(book.state.pending ?? null) !== hash(task.book.state.pending ?? null))
    throw new Error('投递记录已变化')
  const pending = book.state.pending
  if (result === 'absent' && task.mode === 'confirm-empty') {
    delete book.state.pending
    report('已解除待核对状态，未重新投递')
  }
  else {
    settle(book, task.run, result, permanent)
  }
  if (result === 'verified' && pending?.sha) {
    const record = releaseRecord(book, pending, task.notes)
    rememberRelease(book, record)
    await save(dir, 'release.json', record)
  }
  persist(store, book, result === 'verified'
    ? 'chore: record verified draft'
    : 'chore: update delivery status')

  report('台账条目', book.articles.length, '待选', pool(book).length, '暂停', book.state.paused)
  await route(['verified', 'resume', 'absent'].includes(result)
    ? 'done'
    : 'blocked')
}

export async function job(action: string) {
  switch (action) {
    case 'prepare':return withStore(prepare)
    case 'write':return write()
    case 'save': case 'reserve':case 'rejected':return withStore(s => sync(s, action))
    case 'confirm-empty':case 'upload':case 'check':case 'resume':case 'recover':case 'deliver':return wx(action)
    case 'settle':return withStore(finish)
    default:throw new Error('未知任务')
  }
}
