import type { Candidate, Source } from './sources.ts'
import { Buffer } from 'node:buffer'
import { blogEntries, githubEntries, plainText, projectEntries, shortlist } from './sources.ts'

export function redact(text: string) {
  return text
    .replace(/^.*(?:secret|_TOKEN|api[_-]?key|password|\.env\b|@[\w-]+\.\w|^[A-Z_]{4,}=|AKLT[A-Z0-9]{12}|sk-[\w-]{20}|Bearer\s+[\w.-]{15}).*$/gim, '')
    .replace(/\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}\b/g, '[地址]')
    .trim()
}

async function download(url: string) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(25000),
    redirect: 'error',
    headers: { 'User-Agent': 'draft-flow/0.1' }
  })
  if (!response.ok)
    throw new Error(`HTTP ${response.status}`)
  const body = await response.text()
  if (!body.trim())
    throw new Error('来源为空')
  return body
}

// 指定仓库时不依赖个人动态或项目索引。只从固定的 GitHub 主机读取公开 README。
async function directRepo(topic: string): Promise<Candidate> {
  const match = topic.match(/^https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/?(?:[?#].*)?$/i)
  const name = match?.[2]?.replace(/\.git$/i, '')
  if (!name || /^\.+$/.test(name))
    throw new Error('请提供 GitHub 仓库根链接，例如 https://github.com/owner/repo')
  const fullName = `${match![1]}/${name}`
  const repo = `https://github.com/${fullName}`
  const markdown = await download(`https://raw.githubusercontent.com/${fullName}/HEAD/README.md`)
    .catch(async () => {
      const data = JSON.parse(await download(`https://api.github.com/repos/${fullName}/readme`))
      if (data.encoding === 'base64' && typeof data.content === 'string')
        return Buffer.from(data.content, 'base64').toString('utf8')
      return ''
    })
    .catch(() => '')
  const body = redact(markdown).slice(0, 6500)
  if (!body)
    throw new Error(`无法读取 ${repo} 的公开 README，请检查仓库地址和网络`)
  const summary = body.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 260)
  return {
    id: name,
    title: fullName,
    summary,
    repo,
    readme: { title: `${fullName} README`, url: repo, body }
  }
}

export async function collect(topic?: string) {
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
    catch {
      warnings.push(`未能读取候选来源 ${url}`)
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
  ], topic)
  if (!candidates.length)
    throw new Error('没有匹配的素材，请尝试项目名、博客编号或标题关键词')
  return {
    candidates: candidates.map(c => ({
      ...c,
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
    const repo = candidate.repo.slice('https://github.com/'.length)
    const url = `https://raw.githubusercontent.com/${repo}/HEAD/README.md`
    const readme = await download(url).catch(() => '')
    if (readme)
      sources.push({ title: `${repo} README`, url, body: readme })
    else
      warnings.push(`README 不可用 ${url}`)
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
