import type { Client, News } from './api.ts'
import { Buffer } from 'node:buffer'
import { existsSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { blockingIssues, excerpt, reviewedHash, savedArticleSchema, verify } from '../editor/article.ts'
import { sourceList } from '../editor/compose.ts'
import { approved } from '../editor/review.ts'
import { imageBytes, media } from '../render/media.ts'
import { wechat, WechatRejection } from './api.ts'
import { renderContent } from './content.ts'
import { newsSignature } from './signature.ts'
import { withTunnel } from './tunnel.ts'

const meetings = z.array(z.object({
  stage: z.string(),
  lines: z.array(z.object({
    name: z.string(),
    content: z.string()
  }))
}))

export async function prepareDraft(dir: string) {
  const json = async (file: string) => JSON.parse(await readFile(join(dir, file), 'utf8'))
  const article = savedArticleSchema.parse(await json('article.json'))
  const sources = sourceList.parse(await json('sources.json'))
  const report = await json('review.json')
  if (!approved(report.reviews))
    throw new Error('稿件未通过审核，无法投递')
  const last = report.reviews.at(-1)
  const comments = article.aside
    ? meetings.parse(await json('roundtable/sessions.json')).find(m => m.stage === 'article')?.lines
    : []
  const extra = excerpt(article, comments ?? [])
  const check = last.round === undefined
    ? verify
    : blockingIssues
  if (check(article, sources, extra).length)
    throw new Error('稿件不符合当前写作约束，请用 --revise 重新审核')
  if (last.hash !== reviewedHash(article, sources, extra))
    throw new Error('稿件与审核记录不匹配，请用 --revise 重新审核')
  if (Buffer.byteLength(sources[0]!.url) > 1024)
    throw new Error('原文地址超过微信限制')

  const copy = { article, sources, extra }
  const cover = await readFile(join(dir, 'images/cover.png'))
  const items = media(article, sources)
  const images = await Promise.all(items.map(item => imageBytes(dir, item)))
  if (!cover.length || cover.length > 10000000 || images.some(img => !img.length || img.length >= 1000000))
    throw new Error('图片大小不符合微信要求')
  renderContent(copy, items.map(item => item.file))
  return { copy, cover, images }
}

type Draft = Awaited<ReturnType<typeof prepareDraft>>

export async function uploadDraft(api: Client, draft: Draft, dir: string, urls: string[] = []) {
  const { copy, cover, images } = draft
  const { article, sources } = copy
  if (await api.find(article.title))
    throw new Error('微信已有同名草稿，未新建或覆盖')
  const receipt = join(dir, 'wechat.json')
  if (existsSync(receipt))
    throw new Error('此目录可能已投递，请核对草稿箱和 wechat.json')
  for (const bytes of images.slice(urls.length))
    urls.push(await api.figure(bytes))
  const news: News = {
    title: article.title,
    author: savedArticleSchema.parse(article).author,
    digest: article.summary,
    content_source_url: sources[0]!.url,
    content: renderContent(copy, urls),
    thumb_media_id: await api.cover(cover)
  }
  return news
}

export async function submitDraft(api: Client, news: News, dir: string) {
  const receipt = join(dir, 'wechat.json')
  // 请求结果不明时保留本地标记。再次执行仍先查微信，禁止盲目重发。
  const record = (status: string) => JSON.stringify({ title: news.title, status }, null, 2)
  await writeFile(receipt, record('pending'), { flag: 'wx' }).catch(() => {
    throw new Error('无法创建投递记录，可能已投递，请核对草稿箱和 wechat.json')
  })
  const mediaId = await api.add(news).catch(async (error) => {
    // 明确拒绝才允许重试。断网、超时或响应无法解析时必须先核对。
    if (error instanceof WechatRejection)
      await unlink(receipt)
    throw error
  })
  await writeFile(receipt, record('created'))
  const result = await api.read(mediaId)
  const item = result[0]
  let matched = false
  try {
    matched = !!item && result.length === 1 && newsSignature(item) === newsSignature(news)
  }
  catch { /* 微信可能返回无法解析的排版 */ }
  if (!matched) {
    throw new Error('微信草稿已创建，回读与本地不一致，请到草稿箱核对，勿重复投递')
  }
  await writeFile(receipt, record('verified'))
}

export async function createDraft(api: Client, draft: Draft, dir: string) {
  return submitDraft(api, await uploadDraft(api, draft, dir), dir)
}

export async function deliver(path: string) {
  const dir = resolve(path)
  const draft = await prepareDraft(dir)
  await withTunnel(async (agent) => {
    const api = await wechat(agent)
    await createDraft(api, draft, dir)
  })
  return draft.copy.article.title
}
