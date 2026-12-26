import type { Source } from './collect/sources.ts'

// RSS 用 GMT，GitHub Actions 的运行时区也可能与作者不同。
const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

export function authorDate(date: Date) {
  return calendar.format(date)
}

export function publicationDate(raw: string) {
  const date = new Date(raw)
  return Number.isNaN(date.getTime())
    ? undefined
    : authorDate(date)
}

// 只拦住参照时间已变、原文和改稿又用了同一时间词的情况。
// “现在”是否仍然成立、从多篇文章整理出的时间线等交给事实审核。
export function staleTimeIssues(text: string, sources: Source[], today: string) {
  const prose = text.replace(/^\s*>.*$|“[^”\n]*”|「[^」\n]*」/gm, '')
  const year = today.slice(0, 4)
  const issues: string[] = []
  for (const { body, publishedOn } of sources) {
    if (!publishedOn || publishedOn >= today)
      continue
    const terms = new Set<string>()
    if (publishedOn.slice(0, 4) !== year) {
      terms.add('今年')
      terms.add('去年')
      for (const match of body.matchAll(/(?:[一二两三四五六七八九十几]+|\d+)\s*年前/g))
        terms.add(match[0])
    }
    if (publishedOn.slice(0, 7) !== today.slice(0, 7)) {
      for (const word of [
        '本月',
        '上个月',
        '最近几个月',
        '近几个月',
        '最近几天',
        '这几天',
        '前几天',
        '近期'
      ])
        terms.add(word)
    }
    for (const word of terms) {
      if (body.includes(word) && prose.includes(word)) {
        issues.push(`原文发表于 ${publishedOn}，请把沿用的“${word}”换成“当时”或有依据的具体时间。不要只在句首加上原文日期。`)
        break
      }
    }
  }
  return issues
}
