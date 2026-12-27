import type { Candidate, Source } from './sources.ts'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { safe } from '../public.ts'
import { readmeLinks } from './photos.ts'
import { blogEntries, githubEntries, plainText, projectEntries, shortlist } from './sources.ts'

export function redact(text: string) {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '')
    .split('\n')
    .map(line => safe(line)
      ? line
      : '')
    .join('\n')
    .replace(/^.*(?:secret|_TOKEN|api[_-]?key|password|\.env\b|@[\w-]+\.\w|^[A-Z_]{4,}=|AKLT[A-Z0-9]{12}|sk-[\w-]{20}|Bearer\s+[\w.-]{15}).*$/gim, '')
    .replace(/\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}\b/g, '[地址]')
    .trim()
}

async function request(url: string) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(14000),
    redirect: 'error',
    headers: {
      'User-Agent': 'draft-flow/0.1',
      ...url.startsWith('https://api.github.com/') && process.env.PUBLIC_GITHUB_TOKEN
        ? { Authorization: `Bearer ${process.env.PUBLIC_GITHUB_TOKEN}` }
        : {}
    }
  })
  if (!response.ok) {
    const limited = response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')
    const reset = response.headers.get('x-ratelimit-reset')
    const at = limited && reset && /^\d{10}$/.test(reset)
      ? `，额度重置时间 ${new Date(Number(reset) * 1000).toISOString()}`
      : ''
    throw new SourceFailure(`HTTP ${response.status}${limited ? '，请求频率受限' : ''}${at}`, response.status >= 500 || response.status === 408)
  }
  const body = await response.text()
  if (!body.trim())
    throw new SourceFailure('响应为空', true)
  return body
}

export class SourceFailure extends Error {
  readonly retryable: boolean

  constructor(message: string, retryable = false) {
    super(message)
    this.retryable = retryable
  }
}

// 只输出固定诊断，不拼接响应正文、带查询串的地址或底层异常消息。
export function sourceReason(error: unknown) {
  if (error instanceof SourceFailure)
    return error.message
  if (error instanceof SyntaxError)
    return 'JSON 格式无效'
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError')
      return '请求超时或取消'
    const cause = error.cause
    const code = cause && typeof cause === 'object' && 'code' in cause
      ? cause.code
      : undefined
    if (typeof code === 'string' && /^(?:ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT)$/.test(code))
      return `网络异常 ${code}`
  }
  return '连接或读取失败'
}

export async function download(url: string) {
  return request(url).catch((error) => {
    if (error instanceof SourceFailure && !error.retryable)
      throw error
    return request(url)
  })
}

export function repository(url: string) {
  const match = url.trim().match(/^https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/?(?:[?#].*)?$/i)
  const name = match?.[2]?.replace(/\.git$/i, '')
  if (!name || /^\.+$/.test(name))
    throw new Error('请提供 GitHub 仓库根链接，例如 https://github.com/owner/repo')
  return `${match![1]}/${name}`
}

export function decode(content: string) {
  const data = JSON.parse(content)
  if (data.encoding !== 'base64' || typeof data.content !== 'string')
    return ''
  return Buffer.from(data.content, 'base64').toString('utf8')
}

async function readme(fullName: string) {
  const raw = `https://raw.githubusercontent.com/${fullName}/HEAD/README.md`
  const api = `https://api.github.com/repos/${fullName}/readme`
  const markdown = await download(raw).catch(() => download(api).then(decode)).catch(() => '')
  return {
    body: redact(markdown).slice(0, 6500),
    images: readmeLinks(markdown, fullName)
  }
}

// 指定仓库时不依赖个人动态或项目索引。只从固定的 GitHub 主机读取公开 README。
async function directRepo(topic: string): Promise<Candidate> {
  const fullName = repository(topic)
  const name = fullName.split('/')[1]!
  const repo = `https://github.com/${fullName}`
  const { body, images } = await readme(fullName)
  if (!body)
    throw new Error(`无法读取 ${repo} 的公开 README，请检查仓库地址和网络`)
  const summary = body.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 260)
  return {
    id: name,
    title: fullName,
    summary,
    repo,
    readme: {
      title: `${fullName} README`,
      url: repo,
      body,
      images
    }
  }
}

export async function collect(topic?: string, all = false) {
  const warnings: string[] = []
  if (topic && /^https?:\/\/(?:www\.)?github\.com\b/i.test(topic.trim())) {
    const candidate = await directRepo(topic.trim())
    return {
      candidates: [candidate],
      warnings,
      counts: { blogs: 0, projects: 0, repos: 1 }
    }
  }
  async function read(url: string, parse: (content: string) => Candidate[]) {
    try {
      const entries = parse(await download(url))
      if (!entries.length)
        throw new Error('解析后没有候选')
      return entries
    }
    catch (error) {
      warnings.push(`未能读取候选来源 ${url}（${sourceReason(error)}）`)
      return []
    }
  }
  const [blogs, projects, repos] = await Promise.all([
    read('https://imba97.com/feed.xml', blogEntries),
    read('https://projects.imba97.dev/summary.json', s => projectEntries(JSON.parse(s))),
    read('https://api.github.com/users/imba97/repos?sort=pushed&per_page=20', s => githubEntries(JSON.parse(s)))
  ])
  if (!blogs.length && !projects.length && !repos.length)
    throw new Error('所有线上素材来源均不可用')
  const candidates = shortlist(blogs, [
    ...repos,
    ...projects
  ], topic, all)
  if (!candidates.length)
    throw new Error('没有匹配的素材，请尝试项目名、博客编号或标题关键词')
  return {
    candidates: candidates.map(c => ({
      ...c,
      pushedAt: c.repo
        ? repos.find(r => r.repo === c.repo)?.pushedAt
        : undefined,
      blog: c.blog && {
        ...c.blog,
        title: redact(c.blog.title),
        body: redact(c.blog.body).slice(0, 6500)
      },
      searchHint: undefined,
      title: redact(c.title),
      summary: redact(c.summary).slice(0, 260)
    })),
    warnings,
    counts: { blogs: blogs.length, projects: projects.length, repos: repos.length }
  }
}

async function architecture(url: string): Promise<Source> {
  let actual = url
  const html = await download(url).catch(async (err: Error) => {
    if (err.message !== 'HTTP 404' || !url.endsWith('/'))
      throw err
    actual = url.slice(0, -1)
    return download(actual)
  })
  const body = plainText(html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? '')
  if (!body)
    throw new Error('未找到架构正文')
  return { title: '项目架构', url: actual, body }
}

export async function expand(candidate: Candidate, warnings: string[]) {
  const sources: Source[] = []
  if (candidate.blog)
    sources.push(candidate.blog)
  if (candidate.readme) {
    sources.push(candidate.readme)
  }
  else if (candidate.repo) {
    const repo = repository(candidate.repo)
    const { body, images } = await readme(repo)
    if (body) {
      sources.push({
        title: `${repo} README`,
        url: candidate.repo,
        body,
        images
      })
    }
    else {
      warnings.push(`README 不可用 ${candidate.repo}`)
    }
  }
  if (candidate.page) {
    try {
      sources.push(await architecture(candidate.page))
    }
    catch {
      warnings.push(`架构正文不可用 ${candidate.page}`)
    }
  }
  if (!sources.length)
    throw new Error('选中的题目缺少可核实的正文')
  const usable = sources.map(s => ({
    ...s,
    title: redact(s.title),
    body: redact(s.body).slice(0, 6500)
  }))
    .filter(s => s.body && s.title)
  if (!usable.length)
    throw new Error('清理后没有可用于写稿的正文')
  return usable.map((s, index) => ({
    id: `S${index + 1}`,
    ...s
  }))
}
