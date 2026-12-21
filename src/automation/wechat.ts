import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { read, save } from '../editor/session.ts'
import { wechat } from '../wechat/api.ts'
import { prepareDraft, submitDraft, uploadDraft } from '../wechat/draft.ts'
import { newsSignature } from '../wechat/signature.ts'
import { withTunnel } from '../wechat/tunnel.ts'
import { configurationError, reconcile } from './delivery.ts'
import { report } from './summary.ts'
import { dir, out, plan, route } from './task.ts'

export async function wx(action: string) {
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
        await api.preflight()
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
