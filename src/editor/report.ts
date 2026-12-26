import type { Article } from './article.ts'
import type { Review } from './review.ts'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parts } from './blocks.ts'
import { scopeSummary } from './scope.ts'
import { read } from './session.ts'

function indent(value: unknown) {
  const text = typeof value === 'string'
    ? value
    : JSON.stringify(value, null, 2)
  return text
    ? text.replace(/^/gm, '    ')
    : '    （无）'
}

// 只在本地预览调用。差异来自每轮稿件，不使用编辑自述。
export async function reviewReport(out: string, reviews: Review[]) {
  const lines = ['# 逐轮审核与修改对照', '']
  let previous = new Map<string, unknown>()
  for (const [index, r] of reviews.entries()) {
    const scope = r.coverage
    lines.push(`## 第 ${index + 1} 轮 · ${!r.hash
      ? '中断'
      : r.pass ? '通过' : '未通过'}`, '')
    if (!scope) {
      lines.push('这一轮没有完整的审核范围记录。', '')
      previous.clear()
      continue
    }
    lines.push(scopeSummary(scope), '')
    const file = `article-round-${index + 1}.json`
    const current = new Map<string, unknown>()
    if (existsSync(join(out, file))) {
      const article: Article = await read(out, file)
      for (const b of parts(article, scope)) {
        current.set(b.id, b.id === 'aside'
          ? article.aside
          : b.value)
      }
    }
    if (scope.affected.length)
      lines.push(`关联复核 · ${scope.affected.join('、')}`, '')
    if (scope.unchecked.length)
      lines.push(`待核对 · ${scope.unchecked.join('、')}`, '')
    if (index > 0)
      lines.push(`本轮核对 · ${scope.checked.join('、') || '无'}`, '')
    if (r.issues.length) {
      for (const issue of r.issues)
        lines.push(`- ${issue.number} · ${issue.severity} · ${issue.target}`, '', indent(issue.reason), '')
    }
    if (previous.size && current.size) {
      for (const id of [
        ...scope.changed,
        ...scope.removed
      ]) {
        const issues = reviews[index - 1]?.issues.filter(i => i.target === id) ?? []
        const label = issues.map(i => i.number).join('、')
        lines.push(`### ${[id, label].filter(Boolean).join(' · ')}`, '', '修改前', '', indent(previous.get(id)), '', '修改后', '', indent(current.get(id)), '')
      }
    }
    previous = current
  }
  await writeFile(join(out, 'review.md'), lines.join('\n'))
}
