import type { Edition, Meeting } from '../editor/compose.ts'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { excerpt, savedArticleSchema } from '../editor/article.ts'
import { save } from '../editor/compose.ts'
import { banner } from '../editor/desk.ts'
import { measure } from '../editor/plan.ts'
import { scopeSummary } from '../editor/scope.ts'
import { renderContent } from '../wechat/content.ts'
import { escapeText as esc, graphics } from './graphics.ts'
import { renderMarkdown, withoutLinks } from './markdown.ts'
import { imageBytes, marker, media, renderParts } from './media.ts'
import { readingList } from './reading.ts'

function meetingHtml(meeting: Meeting) {
  const lines = meeting.lines.map(({ name, content }) =>
    `<p class="voice"><b>${esc(name)}</b>${esc(content)}</p>`)
  return `<h3>${esc(meeting.title)} · ${lines.length} 条</h3>${lines.join('') || '本场没有有效发言。'}`
}

function notes(edition: Edition, draftHtml: string) {
  const { reviews, article, warnings, plan, metrics } = edition
  const list = (items: string[]) => items.map(item => `<li>${esc(item)}</li>`).join('')
  const checks = reviews.map(r => `<h3>第 ${r.round} 轮 · ${r.pass ? '通过' : '未通过'}</h3>
    <p>${esc(r.note)}</p>
    ${r.coverage
      ? `<details><summary>${scopeSummary(r.coverage)}</summary><ul>${list(([
        ['实际变更', r.coverage.changed],
        ['删除', r.coverage.removed],
        ['关联复核', r.coverage.affected],
        ['本轮核对', r.coverage.checked],
        ['沿用', r.coverage.reused],
        ['未审', r.coverage.unchecked]
      ] as const).map(([label, ids]) => `${label} · ${ids.join('、') || '无'}`))}</ul></details>`
      : ''}
    ${r.coreGap
      ? `<p>核心素材不足 · ${esc(r.coreGap)}</p>`
      : ''}
    <ul>${list(r.changes)}</ul>
    <ul>${list(r.resolved.map(i => `已解决 · ${i.id} · ${i.reason}`))}</ul>
    <ul>${list(r.issues.map(i => `${i.number} · ${i.severity} · ${i.target === '程序校验'
      ? i.reason
      : [i.id, i.target, i.reason, i.fix].join(' · ')}`))}</ul>`).join('')
  const evidence = article.evidence.map(e => `<dt>${esc(e.claim)}</dt>
    <dd><a href="#${e.source}">${e.source}</a>&emsp;${esc(e.quote)}</dd>`).join('')
  return `<section id="review"><small>EDITOR’S NOTES</small><h2>修订与审核</h2>
    <p>正文约 ${measure(article.body).words} 字 · ${edition.sources.length} 份资料${metrics
      ? ` · ${metrics.calls} 次调用 · ${Math.round(metrics.elapsedMs / 1000)} 秒 · 已计入 ${metrics.inputTokens + metrics.outputTokens} tokens`
      : ''}</p>
    ${plan
      ? `<details><summary>${esc(plan.genre)} · 目标 ${plan.target.join('～')} 字 · 写作大纲</summary><ol>${list(plan.sections.map(s => `${s.focus} · ${s.words} 字 · ${s.sources.join(' ')}`))}</ol></details>`
      : ''}
    <ul class="warning">${list(warnings)}</ul>
    <p>摘要&emsp;${esc(article.summary)}</p>
    ${checks}
    <details><summary>内部查证资料</summary><ul>${edition.sources.map(s => `<li id="${s.id}">${s.id} · <a href="${esc(s.url)}">${esc(s.title)}</a></li>`).join('')}</ul></details>
    <details><summary>核对原文 · ${article.evidence.length} 条依据</summary><dl>${evidence}</dl></details>
    <details><summary>查看修订前的正文</summary><div>${draftHtml}</div></details>
  </section>`
}

export async function render(edition: Edition, out: string) {
  const { article, meetings, reviews, sources } = edition
  const draft = savedArticleSchema.parse(JSON.parse(await readFile(join(out, 'draft.json'), 'utf8')))
  const images = await graphics(article, out)
  const items = media(article, sources)
  const inventory: { file: string, width: number, height: number, adapter: string, reason: string }[] = [images[0]!]
  for (const item of items) {
    if (item.digest) {
      const { width, height } = await sharp(await imageBytes(out, item)).metadata()
      inventory.push({
        file: item.file,
        width,
        height,
        adapter: 'original',
        reason: '来自原始资料'
      })
    }
    else {
      inventory.push(images.find(i => i.file === item.file)!)
    }
  }
  await save(out, 'images.json', inventory)
  const css = await readFile(new URL('./preview.css', import.meta.url), 'utf8')
  const ok = reviews.at(-1)?.pass
  const comments = meetings.find(m => m.stage === 'article')?.lines ?? []
  const extra = ok
    ? excerpt(article, comments)
    : []
  const aside = extra.length
    ? `<aside><h3>万事屋有话说 · AI 圆桌</h3>${extra.map(l => `<p><b>${esc(l.name)}</b> ${esc(l.content)}</p>`).join('')}</aside>`
    : ''
  const title = esc(article.title)
  if (ok) {
    const content = renderContent({ article, sources, extra }, items.map(item => item.file))
    await writeFile(join(out, 'wechat.html'), `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>微信排版 · ${title}</title><body style="max-width:390px;margin:24px auto;">${content}</body></html>`)
  }
  const body = renderParts(article.body, renderMarkdown, (i) => {
    const item = items[i]!
    return `<figure><img src="${item.file}" alt="${esc(item.title)}">${item.digest
      ? ''
      : `<figcaption>${esc(item.title)}</figcaption>`}</figure>`
  })
  const reading = readingList(sources)
  const links = reading.map(s => `<li>${esc(s.title)}<br>${esc(s.url)}</li>`)
  const footer = links.length
    ? `<footer><h3>延伸阅读</h3><ol>${links.join('')}</ol></footer>`
    : ''
  const desk = meetings.length
    ? `<section id="desk"><small>AI ROUNDTABLE</small>
    <h2>万事屋编辑室</h2>
    <img loading="lazy" alt="万事屋圆桌 · ci-kit" referrerpolicy="no-referrer" src="${banner}">
    ${meetings.map(meetingHtml).join('')}</section>`
    : ''
  const draftHtml = `<h3>${esc(draft.title)}</h3>${renderMarkdown(draft.body.replace(marker, '（初稿图位）'))}`
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${title} · draft-flow</title><style>${css}</style></head>
<body><nav><a href="#article">正文</a>${ok ? '<a href="wechat.html">微信排版</a>' : ''}${desk ? '<a href="#desk">万事屋</a>' : ''}<a href="#review">审核</a>
<span class="${ok ? '' : 'warning'}">${ok ? '本地预览' : '审核未通过'}</span></nav>
<main><article id="article">
<img alt="${esc([...article.cover, article.coverFeature].filter(Boolean).join(' '))}" src="images/cover.png">
<h1>${title}</h1><small>${esc(article.author)}&emsp; /&emsp; 开发手记</small>
${body}${aside}
${footer}</article>
${desk}${notes(edition, draftHtml)}
</main></body></html>`
  await writeFile(join(out, 'preview.html'), html)
  const refs = reading.map(s => `${esc(s.title)}  \n${s.url}`).join('\n\n')
  const readingText = refs
    ? `\n\n## 延伸阅读\n\n${refs}`
    : ''
  const markdown = renderParts(article.body, withoutLinks, i => `![${items[i]!.title.replace(/[[\]]/g, '')}](${items[i]!.file})`)
  const tail = extra.length
    ? `\n\n## 万事屋有话说 · AI 圆桌\n\n${extra.map(l => `**${l.name}** ${l.content}`).join('\n\n')}`
    : ''
  const copy = ok
    ? markdown
    : esc(markdown).replaceAll('![', '\\![')
  const notice = ok ? '' : '> 审核未通过，仅供核对。\n\n'
  await writeFile(join(out, 'article.md'), `${notice}# ${esc(article.title)}\n\n${article.author}\n\n${copy}${tail}${readingText}\n`)
  if (meetings.length) {
    const records = meetings.map(m =>
      `## ${m.title}\n\n${m.lines.map(l => `**${l.name}** ${l.content}`).join('\n\n') || '本场没有有效发言。'}`)
    await writeFile(join(out, 'roundtable', 'index.md'), `# 万事屋编辑室 · AI 圆桌\n\n![万事屋圆桌](${banner})\n\n${records.join('\n\n')}\n`)
  }
}
