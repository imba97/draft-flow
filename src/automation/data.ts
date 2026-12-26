import type { Store } from './repo.ts'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { publicLink, safe } from '../public.ts'

export function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
    : v)).digest('hex')
}

export { safe } from '../public.ts'

const line = z.string().trim().min(1).max(400).regex(/^[^\r\n]+$/).refine(safe)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const url = z.string().regex(publicLink)
const topicId = z.string().regex(/^TP-\d{3,}$/)
const topic = z.strictObject({
  id: topicId,
  title: line,
  angle: line,
  source: z.literal('manual'),
  status: z.enum([
    'pending',
    'used',
    'archived',
    'failed'
  ]),
  link: url.optional(),
  version: digest,
  issueNumbers: z.array(z.number().int().positive()).default([]),
  idea: z.string().max(8000).refine(safe).optional(),
  feedback: line.optional(),
  failedSource: z.object({ url, version: digest }).optional()
})
const draftId = z.string().regex(/^DF-\d{3,}$/)
const runId = z.string().regex(/^\d+$/)
const sourceKeys = z.array(digest).min(1)
export const writtenSchema = z.array(z.strictObject({
  id: draftId,
  sources: sourceKeys,
  run: runId.optional(),
  releaseRun: runId.optional()
})).refine(list => new Set(list.map(item => item.id)).size === list.length, '入稿编号重复')

// 待核对时暂存回读和归档所需的信息，核实后只留下来源指纹及编号。
const article = z.strictObject({
  id: draftId,
  topicId: topicId.optional(),
  title: line,
  project: line,
  angle: line,
  draftedAt: z.iso.date(),
  sources: sourceKeys
})
const pending = z.strictObject({
  article,
  run: z.string().regex(/^\d+$/),
  sha: z.string().regex(/^[a-f0-9]{40}$/).optional(),
  mediaVerified: z.literal(true).optional(),
  signature: digest
})
const state = z.strictObject({
  written: writtenSchema.default([]),
  topicFloor: z.number().int().nonnegative().optional(),
  failures: z.number().int().nonnegative().default(0),
  paused: z.boolean().default(false),
  lastRun: z.string().optional(),
  lastFailure: z.string().optional(),
  pending: pending.optional()
})
export type Topic = z.infer<typeof topic>
export type State = z.infer<typeof state>
export interface Book { topics: Topic[], state: State }

export function loadBook(store: Store): Book {
  const topics: Topic[] = []
  for (const [path, text] of store.files) {
    if (path.startsWith('topics/')) {
      const match = /^---\n([\s\S]+?)\n---\n/.exec(text)
      if (!match)
        throw new Error('选题格式错误')
      const fields = Object.fromEntries(match[1]!.split('\n').map((row) => {
        const i = row.indexOf(':')
        return [
          row.slice(0, i),
          JSON.parse(row.slice(i + 1))
        ]
      }))
      const t = topic.parse(fields)
      if (path !== `topics/${t.id}.md` || formatTopic(t) !== text)
        throw new Error('选题与元数据不一致，停止覆盖')
      topics.push(t)
    }
  }
  if (!store.files.has('state/delivery.json') && store.files.size)
    throw new Error('已有数据但缺少状态，停止初始化')
  return {
    topics,
    state: state.parse(JSON.parse(store.files.get('state/delivery.json') ?? '{}'))
  }
}

function formatTopic(t: Topic) {
  const fields = Object.entries(t).filter(([,v]) => v !== undefined).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')
  return [
    '---',
    fields,
    '---',
    '',
    `# ${t.title}`,
    '',
    t.angle,
    ...t.idea
      ? ['', '## 原始灵感', '', t.idea]
      : [],
    ...t.feedback
      ? ['', '## 审核记录', '', t.feedback]
      : [],
    ''
  ].join('\n')
}

export function nextId(list: { id: string }[], prefix: 'TP' | 'DF', floor = 0) {
  return `${prefix}-${String(Math.max(floor, ...list.map(a => Number(a.id.slice(3)))) + 1).padStart(3, '0')}`
}

export function persist(store: Store, book: Book, subject: string) {
  const files = new Map<string, string>()
  function put(path: string, data: unknown) {
    files.set(path, `${JSON.stringify(data, null, 2)}\n`)
  }
  const topics = book.topics.map(t => topic.parse(t)).sort((a, b) => Number(a.id.slice(3)) - Number(b.id.slice(3)))
  if (new Set(topics.map(t => t.id)).size !== topics.length)
    throw new Error('灵感编号重复')
  for (const t of topics) files.set(`topics/${t.id}.md`, formatTopic(t))
  put('state/delivery.json', state.parse(book.state))
  put('indexes/topics.json', topics.map(({ id, title, status }) => ({ id, title, status })))
  const pending = topics.filter(t => t.status === 'pending')
  const label = (s: string) => s.replace(/[<>[\]]/g, '')
  files.set('README.md', `${[
    '# Draft Flow 写作灵感',
    '',
    '[提交灵感](https://github.com/imba97/draft-flow-data/issues/new) · [作者灵感](indexes/topics.json) · [创作记录](https://github.com/imba97/draft-flow/releases)',
    '',
    '每次创作从公开资料和作者灵感中选题。入稿后只保留去重标记、编号和投递状态。',
    '',
    `## 待选的作者灵感（${pending.length}）`,
    '',
    ...pending.slice(-30).reverse().map(t => `- [${t.id} ${label(t.title)}](topics/${t.id}.md)`)
  ].join('\n').trimEnd()}\n`)
  store.commit(files, subject)
}
