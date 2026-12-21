import type { Client } from '../wechat/api.ts'
import type { Book, State } from './data.ts'
import { newsSignature, signature } from '../wechat/signature.ts'

export { signature } from '../wechat/signature.ts'

export async function reconcile(api: Client, pending: NonNullable<State['pending']>) {
  const id = await api.find(pending.article.title)
  if (!id)
    return false
  const items = await api.read(id)
  const a = items[0]
  if (!a || items.length !== 1)
    return false
  if (pending.mediaVerified)
    return newsSignature(a) === pending.signature
  return !/<img\b/i.test(a.content) && signature(a.title, a.author, a.content_source_url ?? '', a.content) === pending.signature
}

export function settle(book: Book, run: string, status: 'verified' | 'resume' | 'failed' | 'unknown', permanent = false) {
  const s = book.state
  if (status === 'resume') {
    if (s.pending)
      throw new Error('请先核对投递结果')
    s.paused = false
    s.failures = 0
    delete s.lastFailure
    return
  }
  if (status === 'verified') {
    const p = s.pending
    if (!p)
      throw new Error('缺少待核对任务')
    const t = book.topics.find(t => t.id === p.article.topicId)
    if (!t || book.articles.some(a => a.id === p.article.id))
      throw new Error('选题或台账冲突')
    t.status = 'used'
    book.articles.push(p.article)
    s.lastRun = p.run
    s.failures = 0
    delete s.pending
    delete s.lastFailure
    return
  }
  if (status === 'failed')
    delete s.pending
  if (s.lastFailure !== run)
    s.failures++
  s.lastFailure = run
  if (permanent || s.failures >= 3)
    s.paused = true
}

export function configurationError(e: unknown) {
  return e instanceof Error && /缺少配置|连接参数|错误码 (?:40001|40013|40125|40164|48001|48002|50001)\b/.test(e.message)
}
