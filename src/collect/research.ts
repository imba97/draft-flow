import type { Source } from './sources.ts'
import { decode, download, redact, repository, SourceFailure, sourceReason } from './online.ts'

export interface Catalog {
  repo: string
  revision: string
  files: string[]
}

const releases = 'GitHub Releases'

export async function catalog(repo: string, warnings: string[], focus = ''): Promise<Catalog> {
  const slug = repository(repo)
  const files = [releases]
  let revision = 'HEAD'
  try {
    const result = JSON.parse(await download(`https://api.github.com/repos/${slug}/git/trees/HEAD?recursive=1`))
    if (!/^[a-f0-9]{40}$/.test(result?.sha) || !Array.isArray(result.tree))
      throw new SourceFailure('缺少有效的提交号或目录树')
    const keywords = focus.toLowerCase().match(/[a-z][\w-]{2,}/g) ?? []
    const ranked: { path: string, score: number }[] = []
    if (result.truncated)
      warnings.push('仓库目录被截断，仅对返回的文件排序')
    for (const { type, size, path } of result.tree) {
      if (type !== 'blob' || !size || size > 120000 || typeof path !== 'string')
        continue
      if (!/^[\w.-]+(?:\/[\w.-]+)*\.(?:mdx?|tsx?|jsx?|vue|svelte|go|rs|py|java|kt|php|cs|swift|rb)$/i.test(path)
        || /(?:^|\/)\.|(?:^|\/)(?:dist|vendor|node_modules)\/|secret|credential|password|private.key|\.min\.|^readme\.md$/i.test(path)) {
        continue
      }
      const score = keywords.filter(k => path.toLowerCase().includes(k)).length * 10
        + (/(?:^|\/)(?:docs?|tests?|examples?|src|lib|packages?)\//i.test(path)
          ? 3
          : 0)
        + (/(?:^|\/)(?:main|index|app|cli|usage|architecture|guide)\.|\.(?:test|spec)\./i.test(path)
          ? 4
          : 0)
      ranked.push({ path, score })
    }
    // 各模块依次提供最相关的文件，避免单个目录挤占整个名额。
    const groups = new Map<string, number>()
    const sorted = ranked.sort((a, b) => b.score - a.score).map((item) => {
      const group = item.path.split('/').slice(0, -1).slice(0, 2).join('/')
      const index = groups.get(group) ?? 0
      groups.set(group, index + 1)
      return { ...item, index }
    })
    files.push(...sorted.sort((a, b) => a.index - b.index || b.score - a.score).slice(0, 349).map(f => f.path))
    revision = result.sha
  }
  catch (error) {
    warnings.push(`仓库目录读取失败（${sourceReason(error)}），本轮只能补查公开发布记录`)
  }
  return { repo: slug, revision, files }
}

// 模型只能选择公开目录中的序号，不能提交 URL、路径或命令。
export async function supplement(c: Catalog, index: number): Promise<Source> {
  const path = c.files[index]
  if (!path)
    throw new Error('查证材料编号无效')
  const base = `https://api.github.com/repos/${c.repo}`
  const repo = `https://github.com/${c.repo}`
  if (path === releases) {
    const entries = JSON.parse(await download(`${base}/releases?per_page=4`))
    if (!Array.isArray(entries))
      throw new SourceFailure('发布记录格式无效')
    if (!entries.length)
      throw new SourceFailure('尚无公开发布记录')
    const body = entries.map((r: { tag_name: string, published_at: string, body: string }) =>
      [r.tag_name, r.published_at, r.body].join('\n')).join('\n\n')
    return {
      title: releases,
      url: `${repo}/releases`,
      body: redact(body).slice(0, 3600)
    }
  }
  let text: string
  try {
    text = decode(await download(`${base}/contents/${path}?ref=${c.revision}`))
    if (!text.trim())
      throw new SourceFailure('文件内容为空或编码不支持')
  }
  catch (apiError) {
    try {
      text = await download(`https://raw.githubusercontent.com/${c.repo}/${c.revision}/${path}`)
    }
    catch (rawError) {
      throw new SourceFailure(`API ${sourceReason(apiError)}，原文 ${sourceReason(rawError)}`)
    }
  }
  return {
    title: path,
    url: `${repo}/blob/${c.revision}/${path}`,
    body: redact(text).slice(0, 4200)
  }
}

export function publicSources<T extends Source>(sources: T[]) {
  return sources.filter(s => !s.url.startsWith('https://projects.imba97.dev/')
    && !/^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:blob\/|releases$)/.test(s.url))
}
