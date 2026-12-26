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
  source: z.enum(['ai', 'manual']),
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
const article = z.strictObject({
  id: z.string().regex(/^DF-\d{3,}$/),
  topicId,
  title: line,
  project: line,
  summary: line.optional(),
  highlights: z.array(line).max(3).optional(),
  angle: line,
  draftedAt: z.iso.date(),
  links: z.array(url)
})
const pending = z.strictObject({
  article,
  run: z.string().regex(/^\d+$/),
  sha: z.string().regex(/^[a-f0-9]{40}$/).optional(),
  mediaVerified: z.literal(true).optional(),
  signature: digest
})
const state = z.strictObject({
  seen: z.record(z.string(), digest).default({}),
  organized: digest.optional(),
  evaluated: digest.optional(),
  failures: z.number().int().nonnegative().default(0),
  paused: z.boolean().default(false),
  lastRun: z.string().optional(),
  lastFailure: z.string().optional(),
  pending: pending.optional(),
  recentReleases: z.array(z.strictObject({
    tag_name: z.string().regex(/^article-\d{4}-\d{2}-\d{2}-df-\d{3,}$/),
    target_commitish: z.string().regex(/^[a-f0-9]{40}$/),
    name: z.string().max(255),
    body: z.string().max(100000)
  })).max(10).optional()
})
export type Topic = z.infer<typeof topic>
export type ArticleRecord = z.infer<typeof article>
export type State = z.infer<typeof state>
export interface Book { topics: Topic[], articles: ArticleRecord[], state: State }

export function loadBook(store: Store): Book {
  const topics: Topic[] = []
  const articles: ArticleRecord[] = []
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
    if (path.startsWith('articles/')) {
      const a = article.parse(JSON.parse(text))
      if (path !== `articles/${a.id}.json`)
        throw new Error('台账编号错误')
      articles.push(a)
    }
  }
  if (!store.files.has('state/delivery.json') && store.files.size)
    throw new Error('已有数据但缺少状态，停止初始化')
  return {
    topics,
    articles,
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

export function nextId(list: { id: string }[], prefix: 'TP' | 'DF') {
  return `${prefix}-${String(Math.max(0, ...list.map(a => Number(a.id.slice(3)))) + 1).padStart(3, '0')}`
}

export function persist(store: Store, book: Book, subject: string) {
  const files = new Map<string, string>()
  function put(path: string, data: unknown) {
    files.set(path, `${JSON.stringify(data, null, 2)}\n`)
  }
  const topics = book.topics.map(t => topic.parse(t)).sort((a, b) => Number(a.id.slice(3)) - Number(b.id.slice(3)))
  const articles = book.articles.map(a => article.parse(a)).sort((a, b) => Number(a.id.slice(3)) - Number(b.id.slice(3)))
  const ids = new Set(topics.map(t => t.id))
  if (ids.size !== topics.length || new Set(articles.map(a => a.id)).size !== articles.length || articles.some(a => !ids.has(a.topicId)))
    throw new Error('台账编号或关联有误')
  for (const t of topics) files.set(`topics/${t.id}.md`, formatTopic(t))
  for (const a of articles) put(`articles/${a.id}.json`, a)
  put('state/delivery.json', state.parse(book.state))
  const byTopic = new Map<string, string[]>()
  for (const a of articles) {
    if (!byTopic.has(a.topicId))
      byTopic.set(a.topicId, [])
    byTopic.get(a.topicId)!.push(a.id)
  }
  put('indexes/topics.json', topics.map(t => ({
    id: t.id,
    title: t.title,
    status: t.status,
    articles: byTopic.get(t.id) ?? []
  })))
  put('indexes/articles.json', articles)
  const pending = topics.filter(t => t.source === 'manual' && t.status === 'pending')
  const label = (s: string) => s.replace(/[<>[\]]/g, '')
  files.set('README.md', [
    '# Draft Flow 选题与文章台账',
    '',
    '这里记录写作灵感和已送入微信公众号草稿箱的文章。入稿日期不代表发布日期。',
    '',
    '[提交灵感](https://github.com/imba97/draft-flow-data/issues/new) · [全部选题](indexes/topics.json) · [文章索引](indexes/articles.json)',
    '',
    `## 待选的作者灵感（${pending.length}）`,
    '',
    ...pending.slice(-30).reverse().map(t => `- [${t.id} ${label(t.title)}](topics/${t.id}.md)`),
    '',
    `## 最近入稿（共 ${articles.length} 篇）`,
    '',
    ...articles.slice(-20).reverse().map(a => `- ${a.draftedAt} [${a.id} ${label(a.title)}](articles/${a.id}.json) · [${a.topicId}](topics/${a.topicId}.md)`),
    ''
  ].join('\n'))
  store.commit(files, subject)
}
