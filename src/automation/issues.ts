import type { Book, Topic } from './data.ts'
import type { Store } from './repo.ts'
import { z } from 'zod'
import { hash, nextId, persist, safe } from './data.ts'
import { base, dataToken, endpoint } from './repo.ts'

const owner = z.object({
  id: z.literal(10150208),
  login: z.literal('imba97')
})
const issue = z.object({
  user: owner,
  number: z.number().int().positive(),
  title: z.string().trim().min(1).max(400).refine(safe),
  body: z.string().nullish().transform(v => v?.trim() ?? '').pipe(z.string().max(8000).refine(safe)),
  pull_request: z.never().optional(),
  repository_url: z.literal(endpoint),
  state: z.enum(['open', 'closed'])
})
type Issue = z.infer<typeof issue>
const version = (i: Issue) => hash([i.title, i.body])

export async function github(path: string, method = 'GET', data?: object) {
  const result = await fetch(endpoint + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: { 'User-Agent': 'draft-flow', 'Authorization': `Bearer ${dataToken()}`, 'Content-Type': 'application/json' },
    body: data
      ? JSON.stringify(data)
      : undefined
  })
  if (!result.ok)
    throw new Error(`GitHub Issue 请求失败 ${result.status}`)
  return result.json()
}

async function pages(path: string, request: typeof github) {
  const entries: unknown[] = []
  for (let page = 1; ;page++) {
    const items = z.array(z.unknown()).parse(await request(`${path + (path.includes('?')
      ? '&'
      : '?')}per_page=100&page=${page}`))
    entries.push(...items)
    if (items.length < 100)
      return entries
  }
}

export async function syncIssues(store: Store, book: Book, request = github) {
  const incoming = await pages('/issues?creator=imba97&state=all&sort=created&direction=asc', request)
  const open: { i: Issue, t: Topic }[] = []
  for (const raw of incoming) {
    const parsed = issue.safeParse(raw)
    if (!parsed.success)
      continue
    const i = parsed.data
    let t = book.topics.find(t => t.issueNumbers.includes(i.number))
    if (!t && i.state === 'closed')
      continue
    if (!t) {
      t = {
        id: nextId(book.topics, 'TP', book.state.topicFloor),
        source: 'manual',
        issueNumbers: [i.number],
        title: i.title,
        angle: i.title,
        status: 'pending',
        version: version(i)
      }
      book.topics.push(t)
    }
    if (t.version !== version(i) || t.idea === undefined) {
      t.version = version(i)
      t.title = i.title
      t.angle = i.title
      t.idea = i.body
      t.link = (`${i.title} ${i.body}`).match(/https:\/\/(?:github\.com\/[\w.-]+\/[\w-]+(?:\.[\w-]+)*|imba97\.com\/post\/[\w-]+)(?=\s|$|[)，。])/i)?.[0]
      if (t.status === 'failed')
        t.status = 'pending'
    }
    if (i.state === 'open')
      open.push({ i, t })
  }
  persist(store, book, 'chore: sync author ideas')
  for (const { i, t } of open) {
    const path = `/issues/${i.number}`
    async function current() {
      const r = issue.safeParse(await request(path))
      return r.success && r.data.number === i.number && r.data.state === 'open' && version(r.data) === t.version
    }
    if (!await current())
      continue
    const link = `${base}/blob/main/topics/${t.id}.md`
    const comments = await pages(`${path}/comments`, request)
    const receipt = `已收录到选题池，查看 [${t.id}](${link})`
    const found = comments.some(c => z.object({
      user: z.union([
        owner,
        z.object({
          id: z.literal(41898282),
          login: z.literal('github-actions[bot]'),
          type: z.literal('Bot')
        })
      ]),
      body: z.literal(receipt)
    }).safeParse(c).success)
    if (!found)
      await request(`${path}/comments`, 'POST', { body: receipt })
    if (await current())
      await request(path, 'PATCH', { state: 'closed' })
  }
  return open.length
}
