import type { Edition } from '../editor/compose.ts'
import type { Book, State } from './data.ts'
import { banner } from '../editor/desk.ts'
import { measure } from '../editor/plan.ts'
import { publicLink, safe } from '../public.ts'
import { figures, media } from '../render/media.ts'
import { base } from './repo.ts'

const project = 'https://github.com/imba97/draft-flow'
const omitted = '（已略去不适合公开的内容）'

// 发言和选题来自不可信素材。只允许单行纯文本，不能嵌入远端图片、链接或通知其他账号。
function plain(raw: string, limit = 300) {
  const s = raw.replace(/\s+/g, ' ').trim()
  if (!s || s.length > limit || !safe(s) || /https?:\/\/|www\.|data:|@|\b(?:media_id|access_token|authorization|bearer|password|ssh_private_key)\b|[\w+-]{40,}/i.test(s))
    return omitted
  return s
}

function text(raw: string, limit = 300) {
  return plain(raw, limit).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/([\\`*_[\]~|#!])/g, '\\$1')
}

export function creationNotes(edition: Edition, options: { model?: string, reason: string, roundtable: boolean, draft?: string }) {
  const { article, meetings, reviews, metrics, sources } = edition
  if (!reviews.at(-1)?.pass)
    throw new Error('未通过审核，不能归档')
  const diagrams = figures(article)
  const photosUsed = new Set(media(article, sources).map(i => i.digest).filter(Boolean))
  const lines = [
    '## 创作记录',
    '',
    `- **摘要** ${text(article.summary)}`,
    `- **选题理由** ${text(options.reason)}`,
    `- **正文** 约 ${measure(article.body).words} 字${edition.plan
      ? ` · ${text(edition.plan.genre)}`
      : ''}`,
    `- **配图** 封面 1 张 · 原文配图 ${photosUsed.size} 张 · 技术图 ${diagrams.length} 张`,
    `- **文本模型** ${options.model
      ? text(options.model, 80)
      : '未记录'}`
  ]
  if (metrics) {
    lines.push(`- **创作与审核** ${metrics.calls} 次模型调用 · 约 ${Math.round(metrics.elapsedMs / 1000)} 秒`, `- **已统计 Token** 输入 ${metrics.inputTokens} · 输出 ${metrics.outputTokens}`)
  }
  lines.push('', '## AI 审核', '', '| 轮次 | 阻断 | 修订 | 建议 | 结果 |', '| --- | ---: | ---: | ---: | --- |')
  for (const r of reviews) {
    const counts = ['阻断', '修订', '建议'].map(level => r.issues.filter(i => i.severity === level).length)
    lines.push(`| 第 ${r.round} 轮 | ${counts.join(' | ')} | ${r.pass ? '通过' : '退回'} |`)
  }

  lines.push('', '## 万事屋圆桌', '')
  if (!options.roundtable) {
    lines.push('本次未启用圆桌。')
  }
  else {
    const manuscripts = [article.body, options.draft ?? ''].map(s => s.replace(/\s/g, ''))
    lines.push(`![万事屋圆桌](${banner})`, '')
    for (const stage of ['material', 'article']) {
      const meeting = meetings.find(m => m.stage === stage)
      const comments = meeting?.lines ?? []
      lines.push(`### ${stage === 'material'
        ? '素材吐槽'
        : '成稿吐槽'} · ${comments.length} 条发言`, '')
      if (!comments.length)
        lines.push('本场没有可展示的发言。')
      for (const c of comments) {
        const speech = text(c.content)
        // 发言可能复述正文。保留讨论，跳过长段引文。
        const compact = c.content.replace(/\s/g, '')
        const quoted = speech !== omitted && Array.from(compact.matchAll(/(?=(.{24}))/gu))
          .some(([, part]) => manuscripts.some(body => body.includes(part!)))
        lines.push(`- **${text(c.name, 30)}** ${quoted
          ? omitted
          : speech}`)
      }
      if (stage === 'material')
        lines.push('')
    }
  }
  const used = new Set([
    ...article.evidence.map(e => e.source),
    ...diagrams.flatMap(f => f.sources)
  ])
  const refs = sources.filter(s => used.has(s.id) || s.photos?.some(p => photosUsed.has(p.digest)))
    .filter(s => publicLink.test(s.url))
  lines.push('', '## 本文引用的公开资料', '')
  for (const ref of refs) {
    lines.push(`- [${text(ref.title)}](${ref.url})${ref.publishedOn
      ? ` · ${ref.publishedOn}`
      : ''}`)
  }
  if (!refs.length)
    lines.push('没有可列出的公开引用。')
  return lines.join('\n').trimEnd()
}

export function releaseRecord(book: Book, pending: NonNullable<State['pending']>, notes?: string) {
  const { article: a, run, sha } = pending
  if (book.state.pending || book.state.lastRun !== run || !book.articles.some(v => v.id === a.id && v.title === a.title && v.topicId === a.topicId))
    throw new Error('仅能归档已核实入稿的文章')
  if (!sha)
    throw new Error('未记录创作提交')
  const title = text(a.title)
  const body = [
    `<!-- draft-flow ${a.id} ${run} -->`,
    '',
    `## 《${title}》`,
    '',
    '已写入微信公众号草稿箱，未发布。请登录[公众号后台](https://mp.weixin.qq.com/)按标题查找。',
    '',
    `[${a.id} · 文章台账](${base}/blob/main/articles/${a.id}.json) · [${a.topicId} · 选题](${base}/blob/main/topics/${a.topicId}.md) · [Actions 运行记录](${project}/actions/runs/${run}) · [代码版本](${project}/commit/${sha})`,
    '',
    `- **入稿日期** ${a.draftedAt}`,
    `- **项目或主题** ${text(a.project)}`,
    `- **写作角度** ${text(a.angle)}`,
    '',
    notes ?? '本次通过微信回读补记台账，原运行未保留创作和圆桌明细。'
  ].join('\n')
  return {
    tag_name: `article-${a.draftedAt}-${a.id.toLowerCase()}`,
    target_commitish: sha,
    name: `${a.draftedAt} 《${plain(a.title)}》`,
    body
  }
}

// 只缓存已核实入稿的公开记录，供上传附件前中断或附件过期后单独补发。
export function rememberRelease(book: Book, receipt: ReturnType<typeof releaseRecord>) {
  book.state.recentReleases = [
    receipt,
    ...(book.state.recentReleases ?? []).filter(r => r.tag_name !== receipt.tag_name)
  ].slice(0, 10)
}

export function findRelease(book: Book, key: string) {
  return book.state.recentReleases?.find((r) => {
    const match = /^<!-- draft-flow (DF-\d{3,}) (\d+) -->\n/.exec(r.body)
    if (!match || ![match[1], match[2]].includes(key))
      return false
    const entry = book.articles.find(a => a.id === match[1])
    return entry && r.tag_name === `article-${entry.draftedAt}-${entry.id.toLowerCase()}`
  })
}
