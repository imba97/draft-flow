import type { Article } from './article.ts'
import type { Line } from './desk.ts'
import { figures } from '../render/media.ts'
import { parts } from './blocks.ts'

// 只拦截明确的套话。原文的语气、举例是否自然等由独立审核结合上下文判断。
export function wordingChecks(article: Article, extra: Line[], blocks = parts(article)) {
  const issues: { target: string, reason: string }[] = []
  function check(target: string, field: string, value: string) {
    const text = value.replace(/[\s*`_~]/g, '')
    const phrases = text.match(/卡在了?哪(?:儿|里)?|先别(?:急着)?猜|怎么做|接住|谁来接|哪一个|那一句|补(?:了|上了?)?硬边界|补齐能力|收紧边界|打通链路|最让人意外的|你是否也遇到过|看到这里你可能会问|这篇文章将带你|原文里把它叫作|这里有个刻意保留的边界|通过本节你将掌握|接下来我们一步步|牢记以下几点|本节学习目标/g)
    if (phrases) {
      const hits = Array.from(new Set(phrases)).join('”“')
      issues.push({ target, reason: `${field}去掉套话“${hits}”，改写成具体对象和操作，或删掉这句话` })
    }
  }
  check('title', '标题', article.title)
  check('cover', '封面', article.cover.join(''))
  if (article.coverFeature)
    check('coverFeature', '封面小字', article.coverFeature)
  check('summary', '摘要', article.summary)
  for (const { id, kind, start, value } of blocks) {
    if (start === undefined || kind === 'fence' || kind === 'code_block')
      continue
    const text = String(value)
    check(id, '正文', text)
    if (kind === 'heading' && /替你做哪|看懂差异|值得一提的设计|先看边界|一文看懂|到底能做什么|讲清楚/.test(text))
      issues.push({ target: id, reason: `把小标题「${text}」改为具体的操作或技术名词` })
  }
  for (const [i, fig] of figures(article).entries()) {
    const target = `diagram${i}`
    check(target, '图题', fig.title)
    for (const step of fig.steps) {
      check(target, '图中节点', step.label)
      check(target, '图中说明', step.detail)
    }
  }
  for (const line of extra)
    check('aside', '彩蛋', line.content)
  return Array.from(new Map(issues.map(i => [
    JSON.stringify([i.target, i.reason]),
    i
  ])).values())
}

export function wordingIssues(article: Article, extra: Line[]) {
  return wordingChecks(article, extra).map(i => i.reason)
}
