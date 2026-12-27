import type { Article } from './article.ts'
import type { Line } from './desk.ts'
import { figures } from '../render/media.ts'

// 只拦截明确的套话。原文的语气、举例是否自然等由独立审核结合上下文判断。
export function wordingIssues(article: Article, extra: Line[]) {
  const issues: string[] = []
  function check(field: string, value: string) {
    const text = value.replace(/[\s*`_~]/g, '')
    const phrases = text.match(/卡在了?哪(?:儿|里)?|先别(?:急着)?猜|怎么做|接住|谁来接|哪一个|那一句|补(?:了|上了?)?硬边界|补齐能力|收紧边界|打通链路|最让人意外的|你是否也遇到过|看到这里你可能会问|这篇文章将带你|原文里把它叫作|这里有个刻意保留的边界/g)
    if (phrases) {
      const hits = Array.from(new Set(phrases)).join('”“')
      issues.push(`${field}去掉套话“${hits}”，改写成具体对象和操作，或删掉这句话`)
    }
  }
  check('标题', article.title)
  check('封面', article.cover.join(''))
  if (article.coverFeature)
    check('封面小字', article.coverFeature)
  check('摘要', article.summary)
  check('正文', article.body)
  for (const heading of article.body.match(/^#{2,4} .+$/gm) ?? []) {
    if (/替你做哪|看懂差异|值得一提的设计|先看边界|一文看懂|到底能做什么|讲清楚/.test(heading))
      issues.push(`把小标题「${heading}」改为具体的操作或技术名词`)
  }
  for (const fig of figures(article)) {
    check('图题', fig.title)
    for (const step of fig.steps) {
      check('图中节点', step.label)
      check('图中说明', step.detail)
    }
  }
  for (const line of extra)
    check('彩蛋', line.content)
  return issues
}
