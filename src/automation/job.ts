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
import { compose } from '../editor/compose.ts'
import { createModel } from '../editor/model.ts'
import { read, save } from '../editor/session.ts'
import { render } from '../render/preview.ts'
import { wechat } from '../wechat/api.ts'
import { deliver, prepareDraft } from '../wechat/draft.ts'
import { withTunnel } from '../wechat/tunnel.ts'
import { hash, loadBook, nextId, persist } from './data.ts'
import { configurationError, draftSignature, reconcile, settle } from './delivery.ts'
import { syncIssues } from './issues.ts'
import { creationNotes, releaseRecord } from './release.ts'
import { withStore } from './repo.ts'
import { changed, choices, discover, evaluation, link, organize, pool, version } from './topics.ts'

function report(...args: unknown[]) {
  process.stdout.write(`${args.join(' ')}\n`)
}

const dir = '.state'
const out = `${dir}/draft`
const modeSchema = z.enum([
  'create',
  'issues',
  'discover',
  'organize',
  'resume',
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
    report('公开素材', candidates.length, '来源警告', result.warnings.length)
  }
  const step = nextStep(book, mode, run, scheduled, explicit, candidates)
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
  const done = async (step: string) => {
    await save(dir, 'plan.json', task)
    await route(step)
  }
  if (mode === 'organize') {
    await organize(call, book)
    return done('save')
  }
  if (!explicit)
    await discover(call, book, candidates)
  if (mode === 'discover')
    return done('save')
  const options = await choices(call, book, candidates, explicit)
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
    history: book.articles.slice(-50).map(({ title, angle }) => ({ title, angle }))
  }
  const config = { roundtable: process.env.DRAFT_ROUNDTABLE !== 'false', instruction: process.env.DRAFT_INSTRUCTION?.trim() || undefined }
  let edition = await compose(input, config)
  if (edition && !edition.reviews.at(-1)?.hash) {
    report('复用检查点，重试未完成的阶段')
    edition = await compose(input, config)
  }
  if (!edition) {
    book.state.evaluated = evaluation(book)
    return done('save')
  }
  const verdict = edition.reviews.at(-1)
  if (!verdict?.hash)
    throw new Error('审核中断')
  const selected = await read(out, 'selection.json')
  const { c, t } = options[selected.index]!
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
  if (!verdict.pass) {
    target.status = 'failed'
    target.feedback = '未通过审核，待相关资料变化后重新核对关键事实和操作步骤。'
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
    signature: draftSignature(draft),
    article: {
      id: nextId(book.articles, 'DF'),
      topicId: target.id,
      title,
      project: c.repo?.split('/').at(-1) ?? c.id,
      angle: selected.angle,
      draftedAt: authorDate(new Date()),
      links: publicSources(draft.copy.sources).map(s => s.url)
    }
  }
  // 公开说明只暂存在本次工作目录，不写入数据仓库或运行日志。
  task.notes = creationNotes(edition, {
    model: process.env.AI_TEXT_MODEL,
    reason: selected.reason,
    draft: (await read(out, 'draft.json')).body,
    roundtable: config.roundtable
  })
  const { metrics } = edition
  report('审核通过，轮数', edition.reviews.length, '正文配图', draft.images.length, '已统计 Token', metrics.inputTokens + metrics.outputTokens)
  return done('reserve')
}

async function sync(store: Store, action: string) {
  const task = await plan()
  if (task.before !== snapshot(store))
    throw new Error('远程台账已变化，停止并重新核对')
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
  const { book } = await plan()
  let result = 'failed'
  let permanent = false
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (action === 'deliver') {
        await deliver(out)
        result = 'verified'
      }
      else {
        result = await withTunnel(async (agent) => {
          const api = await wechat(agent)
          if (action === 'recover') {
            return await reconcile(api, book.state.pending!)
              ? 'verified'
              : 'unknown'
          }
          await api.find('')
          return action === 'resume'
            ? 'resume'
            : 'checked'
        })
      }
      break
    }
    catch (error) {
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
  settle(book, task.run, result, permanent)
  persist(store, book, result === 'verified'
    ? 'chore: record verified draft'
    : 'chore: update delivery status')
  if (result === 'verified' && pending?.sha)
    await save(dir, 'release.json', releaseRecord(book, pending, task.notes))
  report('台账条目', book.articles.length, '待选', pool(book).length, '暂停', book.state.paused)
  await route(['verified', 'resume'].includes(result)
    ? 'done'
    : 'blocked')
}

export async function job(action: string) {
  switch (action) {
    case 'prepare':return withStore(prepare)
    case 'write':return write()
    case 'save': case 'reserve':case 'rejected':return withStore(s => sync(s, action))
    case 'check':case 'resume':case 'recover':case 'deliver':return wx(action)
    case 'settle':return withStore(finish)
    default:throw new Error('未知任务')
  }
}
