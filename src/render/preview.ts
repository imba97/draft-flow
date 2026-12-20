import type { Edition, Meeting } from '../editor/compose.ts'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import MarkdownIt from 'markdown-it'
import { excerpt, savedArticleSchema } from '../editor/article.ts'
import { save } from '../editor/compose.ts'
import { banner } from '../editor/desk.ts'
import { escapeText as esc, graphics } from './graphics.ts'

const md = new MarkdownIt({ html: false }).disable(['image', 'link', 'autolink'])

function meetingHtml(meeting: Meeting) {
  const lines = meeting.lines.map(({ name, content }) =>
    `<p class="voice"><b>${esc(name)}</b>${esc(content)}</p>`)
  return `<h3>${esc(meeting.title)} · ${lines.length} 条</h3>${lines.join('') || '本场没有有效发言。'}`
}

function notes(edition: Edition, draftHtml: string) {
  const { reviews, article, warnings } = edition
  const list = (items: string[]) => items.map(item => `<li>${esc(item)}</li>`).join('')
  const checks = reviews.map(r => `<h3>第 ${r.round} 轮 · ${r.pass ? '通过' : '未通过'}</h3>
    <p>${esc(r.note)}</p>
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
    <ul class="warning">${list(warnings)}</ul>
    <p>摘要&emsp;${esc(article.summary)}</p>
    ${checks}
    <details><summary>核对原文 · ${article.evidence.length} 条依据</summary><dl>${evidence}</dl></details>
    <details><summary>查看修订前的正文</summary><div>${draftHtml}</div></details>
  </section>`
}

export async function render(edition: Edition, out: string) {
  const { article, meetings, reviews, sources } = edition
  const draft = savedArticleSchema.parse(JSON.parse(await readFile(join(out, 'draft.json'), 'utf8')))
  const images = await graphics(article, out)
  await save(out, 'images.json', images)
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
  const fig = article.figure
  const figure = fig
    ? `<figure><img src="images/figure.png" alt="${esc(fig.title)}"><figcaption>${esc(fig.title)}</figcaption></figure>`
    : ''
  const body = article.body.split('[[figure]]').map(part => md.render(part)).join(figure)
  const links = sources.map(s => `<li id="${s.id}"><a href="${esc(s.url)}">${esc(s.title)}</a></li>`)
  const desk = meetings.length
    ? `<section id="desk"><small>AI ROUNDTABLE</small>
    <h2>万事屋编辑室</h2>
    <img loading="lazy" alt="万事屋圆桌 · ci-kit" referrerpolicy="no-referrer" src="${banner}">
    ${meetings.map(meetingHtml).join('')}</section>`
    : ''
  const draftHtml = `<h3>${esc(draft.title)}</h3>${md.render(draft.body.replace('[[figure]]', '（初稿图位）'))}`
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${title} · draft-flow</title><style>${css}</style></head>
<body><nav><a href="#article">正文</a>${desk ? '<a href="#desk">万事屋</a>' : ''}<a href="#review">审核</a>
<span class="${ok ? '' : 'warning'}">${ok ? '本地预览' : '审核未通过'}</span></nav>
<main><article id="article">
<img alt="${esc([...article.cover, article.coverFeature].filter(Boolean).join(' '))}" src="images/cover.png">
<h1>${title}</h1><small>${esc(article.author)}&emsp; /&emsp; 开发手记</small>
${body}${aside}
<footer><h3>延伸阅读</h3><ol>${links.join('')}</ol></footer></article>
${desk}${notes(edition, draftHtml)}
</main></body></html>`
  await writeFile(join(out, 'preview.html'), html)
  const refs = sources.map(s => `- [${esc(s.title)}](<${s.url}>)`).join('\n')
  const markdown = article.body.replace('[[figure]]', () => fig
    ? `![${fig.title}](images/figure.png)`
    : '')
  const tail = extra.length
    ? `\n\n## 万事屋有话说 · AI 圆桌\n\n${extra.map(l => `**${l.name}** ${l.content}`).join('\n\n')}`
    : ''
  const copy = ok
    ? markdown
    : esc(markdown).replaceAll('![', '\\![')
  const notice = ok ? '' : '> 审核未通过，仅供核对。\n\n'
  await writeFile(join(out, 'article.md'), `${notice}# ${esc(article.title)}\n\n${article.author}\n\n${copy}${tail}\n\n## 延伸阅读\n\n${refs}\n`)
  if (meetings.length) {
    const records = meetings.map(m =>
      `## ${m.title}\n\n${m.lines.map(l => `**${l.name}** ${l.content}`).join('\n\n') || '本场没有有效发言。'}`)
    await writeFile(join(out, 'roundtable', 'index.md'), `# 万事屋编辑室 · AI 圆桌\n\n![万事屋圆桌](${banner})\n\n${records.join('\n\n')}\n`)
  }
}
