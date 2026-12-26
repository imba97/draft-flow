import type { Candidate } from '../collect/sources.ts'
import type { Book } from './data.ts'
import type { Store } from './repo.ts'
import type { Mode } from './task.ts'
import { mkdir } from 'node:fs/promises'
import process from 'node:process'
import { z } from 'zod'
import { collect } from '../collect/online.ts'
import { unused } from '../collect/unused.ts'
import { read, save } from '../editor/session.ts'
import { hash, loadBook, persist } from './data.ts'
import { settle } from './delivery.ts'
import { syncIssues } from './issues.ts'
import { baseline, mergeIdeas } from './merge-ideas.ts'
import { findRelease, releaseRecord } from './release.ts'
import { withStore } from './repo.ts'
import { report } from './summary.ts'
import { dir, modeSchema, plan, route, snapshot } from './task.ts'
import { available, link, pendingIdeas, reopen } from './topics.ts'
import { wx } from './wechat.ts'
import { write } from './write.ts'

export function nextStep(book: Book, mode: Mode, run: string, scheduled: boolean, explicit: boolean, candidates: Candidate[]) {
  const { state } = book
  if (mode === 'resume')
    return state.pending ? 'recover' : 'resume'
  if (state.pending)
    return 'recover'
  if (state.lastRun === run || state.written.some(r => r.run === run) || (scheduled && state.paused))
    return 'done'
  // 在创建任务的快照前恢复有新证据的选题，后续匹配与研究沿用同一份结果。
  if (!explicit)
    reopen(book, candidates)
  if (explicit
    ? candidates.some(unused(state.written))
    : available(book, candidates).length || pendingIdeas(book).length) {
    return 'check'
  }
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
  if (mode === 'release') {
    const prior = findRelease(book, topic ?? '')
    if (!prior)
      throw new Error('找不到可补发的创作记录')
    await save(dir, 'release-run.json', prior)
    return route('done')
  }
  if (mode === 'create' && (book.state.lastRun === run || book.state.written.some(r => r.run === run)))
    return route('done')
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
  const original = baseline(book)
  const explicit = Boolean(topic)
  let candidates: Candidate[] = []
  if (mode === 'create' && !book.state.pending && book.state.lastRun !== run && !(scheduled && book.state.paused)) {
    const result = await collect(topic || undefined, true)
    candidates = result.candidates.filter(unused(book.state.written))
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
    report('公开素材', result.candidates.length, '去重后', candidates.length, '来源警告', result.warnings.length)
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
    baseline: original,
    explicit,
    candidates
  })
  await route(step)
}

async function sync(store: Store, action: string) {
  const task = await plan()
  if (task.before !== snapshot(store))
    mergeIdeas(task.book, loadBook(store), task.baseline)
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
    await save(dir, 'release.json', record)
  }
  persist(store, book, result === 'verified'
    ? 'chore: record verified draft'
    : 'chore: update delivery status')

  report('已入稿', book.state.written.length, '待选灵感', pendingIdeas(book).length, '暂停', book.state.paused)
  await route(['verified', 'resume', 'absent'].includes(result)
    ? 'done'
    : 'blocked')
}

export async function job(action: string) {
  switch (action) {
    case 'prepare':
      return withStore(prepare)
    case 'write':
      return write()
    case 'save':
    case 'reserve':
    case 'rejected':
      return withStore(s => sync(s, action))
    case 'confirm-empty':
    case 'upload':
    case 'check':
    case 'resume':
    case 'recover':
    case 'deliver':
      return wx(action)
    case 'settle':
      return withStore(finish)
    default:
      throw new Error('未知任务')
  }
}
