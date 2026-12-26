import type { State } from '../automation/data.ts'
import type { Candidate } from './sources.ts'
import { z } from 'zod'
import { hash, writtenSchema } from '../automation/data.ts'
import { base, endpoint } from '../automation/repo.ts'
import { collect, decode, download } from './online.ts'

export function sourceKey(link: string) {
  const url = new URL(link)
  const path = url.pathname.replace(/\/+$/, '')
  if (url.hostname === 'github.com') {
    const root = path.split('/').slice(0, 3).join('/').replace(/\.git$/i, '')
    return hash(`github:${root.toLowerCase()}`)
  }
  if (url.hostname === 'imba97.com' && path.startsWith('/post/'))
    return hash(`blog:${path.slice(6)}`)
  throw new Error('无法识别素材来源')
}

export function sourceKeys(candidate: Candidate) {
  return [
    ...new Set([candidate.blog?.url, candidate.repo, candidate.readme?.url]
      .filter((url): url is string => Boolean(url))
      .map(sourceKey))
  ]
}

// 在模型和圆桌之前过滤，标题、摘要、构建版本均不影响判断。
export function blockedSources(written: State['written']) {
  return new Set([
    sourceKey(base),
    ...written.flatMap(item => item.sources)
  ])
}

export function unused(written: State['written']) {
  const seen = blockedSources(written)
  return (candidate: Candidate) => {
    const keys = sourceKeys(candidate)
    return keys.length > 0 && keys.every(key => !seen.has(key))
  }
}

export async function localCandidates(topic?: string) {
  const raw = await download(`${endpoint}/contents/state/delivery.json?ref=main`)
  const { written } = z.object({ written: writtenSchema }).parse(JSON.parse(decode(raw)))
  const batch = await collect(topic, true)
  return {
    ...batch,
    candidates: batch.candidates.filter(unused(written))
  }
}
