import type { Source } from './sources.ts'
import { decode, download, redact, repository } from './online.ts'

export interface Catalog {
  repo: string
  revision: string
  files: string[]
}

const releases = 'GitHub Releases'

export async function catalog(repo: string, warnings: string[]): Promise<Catalog> {
  const slug = repository(repo)
  const files = [releases]
  let revision = 'HEAD'
  try {
    const result = JSON.parse(await download(`https://api.github.com/repos/${slug}/git/trees/HEAD?recursive=1`))
    if (!/^[a-f0-9]{40}$/.test(result.sha))
      throw new Error('invalid revision')
    revision = result.sha
    for (const { type, size, path } of result.tree) {
      if (type !== 'blob' || !size || size > 120000 || typeof path !== 'string')
        continue
      if (!/^[\w.-]+(?:\/[\w.-]+)*\.(?:mdx?|tsx?|jsx?|vue|svelte|go|rs|py|java|kt|php|cs|swift|rb)$/i.test(path)
        || /(?:^|\/)\.|(?:^|\/)(?:dist|vendor|node_modules)\/|secret|credential|password|private.key|\.min\.|^readme\.md$/i.test(path)) {
        continue
      }
      files.push(path)
      if (files.length >= 350)
        break
    }
  }
  catch {
    warnings.push('仓库目录读取失败，只能补查公开发布记录')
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
    const body = entries.map((r: { tag_name: string, published_at: string, body: string }) =>
      [r.tag_name, r.published_at, r.body].join('\n')).join('\n\n')
    return {
      title: releases,
      url: `${repo}/releases`,
      body: redact(body).slice(0, 3600)
    }
  }
  const text = await download(`${base}/contents/${path}?ref=${c.revision}`).then(decode).catch(() => download(`https://raw.githubusercontent.com/${c.repo}/${c.revision}/${path}`))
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
