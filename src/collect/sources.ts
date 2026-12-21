import type { DefaultTreeAdapterMap } from 'parse5'
import { XMLParser } from 'fast-xml-parser'
import { parseFragment } from 'parse5'
import { z } from 'zod'
import { publicationDate } from '../dates.ts'
import { photoLinks } from './photos.ts'

export interface Source {
  title: string
  url: string
  body: string
  images?: { url: string, title: string }[]
  photos?: { url: string, title: string, id: string, digest: string }[]
  publishedOn?: string
}

export interface Candidate {
  id: string
  title: string
  summary: string
  searchHint?: string
  blog?: Source
  repo?: string
  readme?: Source
  page?: string
  pushedAt?: string
}

type Node = DefaultTreeAdapterMap['node']

function visible(node: Node): string {
  if (node.nodeName === '#text' && 'value' in node)
    return node.value
  if (!('childNodes' in node) || [
    'script',
    'style',
    'iframe',
    'noscript',
    'svg'
  ].includes(node.nodeName)) {
    return ''
  }
  const content = node.childNodes.map(visible).join('')
  return /^(?:p|h[1-6]|li|pre|br|div)$/.test(node.nodeName)
    ? `${content}\n`
    : content
}

export function plainText(html: string) {
  return visible(parseFragment(html)).replace(/\n\s*\n/g, '\n').trim()
}

const itemSchema = z.object({
  'title': z.string(),
  'link': z.string().regex(/^https:\/\/imba97\.com\/post\/[\w-]+\/?$/),
  'description': z.string().default(''),
  'pubDate': z.string().default(''),
  'content:encoded': z.string().min(1)
})

export function blogEntries(xml: string): Candidate[] {
  const parser = new XMLParser({ processEntities: false, parseTagValue: false })
  const items = parser.parse(xml)?.rss?.channel?.item
  return [items].flat().flatMap((entry) => {
    const result = itemSchema.safeParse(entry)
    if (!result.success)
      return []
    const { title, link, pubDate } = result.data
    const body = plainText(result.data['content:encoded'])
    if (!body)
      return []
    return [
      {
        id: link.replace(/\/$/, '').split('/').pop()!,
        title,
        // RSS 的概述可能混淆年限和做法，选题也直接摘自作者正文。
        searchHint: plainText(result.data.description).slice(0, 190),
        summary: body.replace(/\s+/g, ' ').slice(0, 190),
        blog: {
          title,
          url: link,
          body,
          images: photoLinks(result.data['content:encoded'], link),
          publishedOn: publicationDate(pubDate)
        }
      }
    ]
  })
}

const project = z.object({
  id: z.string().min(1),
  name: z.string(),
  description: z.string(),
  repository: z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/),
  pages: z.array(z.object({
    lang: z.string(),
    type: z.string(),
    url: z.string()
  })).default([])
})

export function projectEntries(data: unknown): Candidate[] {
  return z.object({
    projects: z.array(z.unknown())
  }).parse(data).projects.flatMap((entry) => {
    const result = project.safeParse(entry)
    if (!result.success)
      return []
    const { name, id, description, repository, pages } = result.data
    const page = pages.find(p => p.lang === 'zh-CN' && p.type === 'architecture')
    return [
      {
        id,
        title: name,
        summary: description,
        repo: repository.replace(/\/$/, ''),
        page: page?.url.startsWith('https://projects.imba97.dev/')
          ? page.url
          : undefined
      }
    ]
  })
}

export function githubEntries(data: unknown): Candidate[] {
  const repos = z.array(z.object({
    full_name: z.string(),
    description: z.string().nullable(),
    fork: z.boolean(),
    archived: z.boolean(),
    pushed_at: z.string().nullable().optional()
  })).parse(data)
  return repos.filter(r => !r.fork && !r.archived && /^imba97\/[\w.-]+$/.test(r.full_name))
    .map(r => ({
      id: r.full_name.split('/')[1]!,
      title: r.full_name,
      pushedAt: r.pushed_at ?? undefined,
      summary: r.description ?? '',
      repo: `https://github.com/${r.full_name}`
    }))
}

function normalized(text: string) {
  return text.toLowerCase().replace(/[\s_-]+/g, '')
}

export function shortlist(blogs: Candidate[], projects: Candidate[], topic = '', all = false) {
  const unique = [
    ...new Map(projects.map(p => [p.repo, p])).values()
  ]
  const linked = new Set<string>()
  const merged = blogs.map((blog) => {
    const text = normalized(`${blog.title} ${blog.searchHint ?? ''} ${blog.blog?.body.slice(0, 450)}`)
    const match = unique.filter(p => p.id.length >= 4 && text.includes(normalized(p.id)))
      .sort((a, b) => b.id.length - a.id.length)[0]
    if (match) {
      linked.add(match.id)
      return { ...blog, repo: match.repo, page: match.page }
    }
    return blog
  })
  const other = unique.filter(p => !linked.has(p.id))
  if (all && !topic) {
    return [
      ...merged,
      ...other
    ]
  }
  if (!topic) {
    // 定期换一组旧文，给阶段回顾留出位置。
    const older = merged.slice(6)
    const start = Math.floor(Date.now() / 86400000) % Math.max(1, older.length)
    return [
      ...merged.slice(0, 6),
      ...other.slice(0, 4),
      ...older.slice(start, start + 2)
    ]
  }
  const needle = normalized(String(topic))
  if (!needle)
    return []
  if (/^\d+$/.test(needle))
    return merged.filter(c => c.id === needle)
  if (needle.startsWith('https://imba97.com/post/'))
    return merged.filter(c => c.blog?.url.replace(/\/$/, '') === String(topic).replace(/\/$/, ''))
  const candidates = [
    ...merged,
    ...other
  ]
  const matches = candidates.filter(c => normalized([
    c.title,
    c.id,
    c.repo,
    c.summary,
    c.searchHint,
    c.blog?.url
  ].join(' ')).includes(needle))
  return matches.slice(0, 10)
}
