import type { Article, EvidenceSource } from './article.ts'
import type { Line } from './desk.ts'
import { createHash } from 'node:crypto'
import { compareSnapshots, createSnapshot } from '@ci-kit/review'
import { z } from 'zod'
import { articleMarkdown } from '../render/markdown.ts'
import { figures, marker } from '../render/media.ts'

const md = articleMarkdown()
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const ids = z.array(z.string())
export const coverageSchema = z.object({
  blocks: z.array(z.object({
    id: z.string(),
    hash: z.string(),
    kind: z.string(),
    dependencies: ids,
    sources: ids,
    round: z.number().int(),
    issues: ids
  })),
  versions: z.record(z.string(), z.string()),
  changed: ids,
  removed: ids,
  affected: ids,
  requested: ids,
  checked: ids,
  unchecked: ids,
  reused: ids
})
export type Coverage = z.infer<typeof coverageSchema>

interface Part {
  id: string
  kind: string
  value: unknown
  hash: string
  start?: number
  end?: number
  sources: string[]
  dependencies: string[]
}

// 按 Markdown 顶层范围切分，列表、表格、引用和含空行的代码块保持完整。
export function parts(article: Article, prior?: Coverage, extra: Line[] = []) {
  const result: Part[] = []
  function add(id: string, kind: string, value: unknown, sources: string[] = []) {
    const part: Part = {
      id,
      kind,
      value,
      hash: digest(value),
      sources,
      dependencies: []
    }
    result.push(part)
    return part
  }
  add('title', '标题', article.title)
  add('summary', '摘要', article.summary)
  add('cover', '封面', article.cover)
  if (article.coverFeature)
    add('coverFeature', '小字', article.coverFeature)
  const lines = article.body.split('\n')
  const body: Part[] = []
  for (const token of md.parse(article.body, {})) {
    if (token.level !== 0 || !token.map || token.nesting < 0)
      continue
    const [start, end] = token.map
    const value = lines.slice(start, end).join('\n')
    const part = add(`paragraph${body.length}`, token.type.replace(/_open$/, ''), value)
    part.start = start
    part.end = end
    body.push(part)
  }
  // 先保留原文未变的 ID，再让同位置的修订继承编号，插入段落不挤占后文。
  const old = prior?.blocks.filter(b => b.id.startsWith('paragraph')) ?? []
  const pool = new Set(old)
  const kept = new Set<Part>()
  for (const block of body) {
    const exact = old.find(b => pool.has(b) && b.hash === block.hash && b.kind === block.kind)
    if (exact) {
      block.id = exact.id
      pool.delete(exact)
      kept.add(block)
    }
  }
  let next = Math.max(-1, ...old.map(b => Number(b.id.slice(9)))) + 1
  for (const [i, part] of body.entries()) {
    if (kept.has(part))
      continue
    const replaced = old[i]
    part.id = replaced && pool.delete(replaced)
      ? replaced.id
      : `paragraph${next++}`
  }
  const diagrams = figures(article)
  let figure = 0
  for (const [i, block] of body.entries()) {
    if (block.value !== '[[figure]]')
      continue
    const image = diagrams[figure]
    if (!image)
      continue
    const diagram = add(`diagram${figure++}`, '技术图', image, image.sources)
    diagram.dependencies = body.slice(Math.max(0, i - 1), i + 2).map(b => b.id)
  }
  article.evidence.forEach((e, i) => add(`evidence${i}`, '依据', e, [e.source]))
  if (article.aside)
    add('aside', '彩蛋', extra)
  return result
}

export function reviewScope(article: Article, sources: EvidenceSource[], extra: Line[], prior?: Coverage) {
  const current = parts(article, prior, extra)
  const versions = Object.fromEntries(sources.map(s => [
    s.id,
    digest(s)
  ]))
  const old = new Map(prior?.blocks.map(b => [b.id, b]))
  // 用已保存的摘要对比，旧稿无需反向还原原文和素材。
  function snapshot(blocks: Pick<Part, 'id' | 'kind' | 'hash'>[], refs: Record<string, string>) {
    return createSnapshot({
      blocks: blocks.map(({ id, kind, hash }) => ({ id, kind, value: hash })),
      sources: Object.entries(refs).map(([id, value]) => ({ id, value }))
    })
  }
  const diff = compareSnapshots(prior && snapshot(prior.blocks, prior.versions), snapshot(current, versions))
  const { removed } = diff
  const edits = new Set([
    ...diff.added,
    ...diff.changed
  ])
  const changed = prior
    ? current.filter(b => edits.has(b.id)).map(b => b.id)
    : []
  const dirty = new Set([
    ...changed,
    ...removed
  ])
  const required = new Set(changed)
  const affected: string[] = []
  const updatedSources = [
    ...diff.sources.changed,
    ...diff.sources.removed
  ]
  const body = current.filter(b => b.start !== undefined)
  const previousBody = prior?.blocks.filter(b => b.id.startsWith('paragraph')) ?? []
  const positions = previousBody.map(b => b.id)
  for (const [index, b] of body.entries()) {
    const pos = positions.indexOf(b.id)
    if (pos >= 0 && (positions[pos - 1] !== body[index - 1]?.id || positions[pos + 1] !== body[index + 1]?.id))
      dirty.add(b.id)
    if (updatedSources.length && !old.get(b.id)?.sources.length)
      dirty.add(b.id)
  }
  for (const b of current) {
    const last = old.get(b.id)
    if (!last?.round || last.issues.length || prior?.unchecked.includes(b.id))
      required.add(b.id)
    if (last && !required.has(b.id) && (dirty.has(b.id)
      || [
        ...last.dependencies,
        ...b.dependencies
      ].some(id => dirty.has(id))
      || last.sources.some(id => updatedSources.includes(id))
      || (updatedSources.length && !last.sources.length))) {
      required.add(b.id)
      affected.push(b.id)
    }
  }
  // 来源或关联块变化时，沿依赖方向复核，处理循环引用，不扩大到只读上下文。
  for (const id of affected)
    dirty.add(id)
  for (const id of dirty) {
    for (const b of current) {
      if (required.has(b.id) || !old.get(b.id)?.dependencies.includes(id))
        continue
      required.add(b.id)
      affected.push(b.id)
      dirty.add(b.id)
    }
  }
  const requested = current.filter(b => required.has(b.id)).map(b => b.id)
  const reused = current.filter(b => !required.has(b.id)).map(b => b.id)
  const blocks = current.map(({ id, kind, hash, sources, dependencies }) => {
    const last = old.get(id)
    return {
      id,
      kind,
      hash,
      sources: last?.sources ?? sources,
      dependencies: last?.dependencies ?? dependencies,
      round: last?.round ?? 0,
      issues: last?.issues ?? []
    }
  })
  const record: Coverage = {
    blocks,
    versions,
    changed,
    removed,
    affected,
    requested,
    checked: [],
    unchecked: requested,
    reused
  }
  return { current, record }
}

export function programTarget(reason: string, blocks: Part[]) {
  if (/^(?:文章)?标题/.test(reason))
    return 'title'
  if (reason.startsWith('摘要'))
    return 'summary'
  if (reason.startsWith('封面'))
    return 'cover'
  const snippet = reason.match(/「(.+?)」|“(.+?)”/s)
  const word = snippet?.[1] ?? snippet?.[2]?.split('”“')[0]
  if (word) {
    const matches = blocks.filter(b => (!reason.startsWith('原文发表于') || b.kind !== '依据') && JSON.stringify(b.value).includes(word))
    if (matches.length === 1)
      return matches[0]!.id
  }
  if (/图示|分支图/.test(reason) && blocks.filter(b => b.kind === '技术图').length === 1)
    return 'diagram0'
  return '程序校验'
}

export function patchBody(body: string, blocks: Part[], patch: Record<string, unknown>) {
  const lines = body.split('\n')
  for (const b of blocks.slice().reverse()) {
    if (b.start === undefined || b.end === undefined || !(b.id in patch))
      continue
    const value = String(patch[b.id])
    if (JSON.stringify(value.match(marker)) !== JSON.stringify(String(b.value).match(marker)))
      throw new Error('局部修改不可增删或替换图位')
    // MarkdownIt 会把列表与下一段之间的空行算进列表范围。替换列表时保留这些分隔行。
    let end = b.end
    while (end > b.start && !lines[end - 1]!.trim())
      end--
    lines.splice(b.start, end - b.start, ...value.split('\n'))
  }
  return lines.join('\n').trim()
}
