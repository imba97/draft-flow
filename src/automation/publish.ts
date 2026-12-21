import type { releaseRecord } from './release.ts'

type ReleaseRecord = ReturnType<typeof releaseRecord>
interface RemoteRelease {
  id: number
  body: string
  name: string
  tag_name: string
  draft: boolean
}

const api = 'https://api.github.com/repos/imba97/draft-flow'

export async function publish(record: ReleaseRecord, token: string, request = fetch) {
  const { tag_name: tag, target_commitish: sha, name, body } = record
  const match = /^article-(\d{4}-\d{2}-\d{2})-(df-\d{3,})$/.exec(tag)
  const marker = /^<!-- draft-flow (DF-\d{3,}) \d+ -->\n/.exec(body)
  if (!token || !match || marker?.[1] !== match[2]!.toUpperCase() || !/^[a-f0-9]{40}$/.test(sha)
    || !name.startsWith(`${match[1]} 《`) || name.length > 255 || body.length > 100000) {
    throw new Error('发布记录不完整')
  }

  async function github<T>(path: string, method = 'GET', payload?: object): Promise<T | null> {
    const response = await request(api + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'draft-flow'
      },
      body: payload
        ? JSON.stringify(payload)
        : undefined
    })
    if (method === 'GET' && response.status === 404)
      return null
    if (!response.ok)
      throw new Error(`GitHub Release 请求失败 ${response.status}`)
    return await response.json() as T
  }

  const path = `/releases/tags/${tag}`
  async function lookup() {
    const release = await github<RemoteRelease>(path)
    if (release?.body)
      release.body = release.body.replaceAll('\r\n', '\n')
    const ref = await github<{ object: { type: string, sha: string } }>(`/git/ref/tags/${tag}`)
    if (ref && (ref.object?.type !== 'commit' || ref.object?.sha !== sha))
      throw new Error('标签已属于其他提交')
    if (release && (!ref || release.tag_name !== tag || !Number.isSafeInteger(release.id) || release.draft || !release.body?.startsWith(marker![0])))
      throw new Error('拒绝覆盖其他 Release')
    return release
  }
  const current = await lookup()
  const same = (r: { name: string, body: string } | null) => r?.name === name && r.body === body
  if (same(current))
    return
  // 超时或写入冲突后只查询结果。未知状态留给独立的归档任务重试。
  try {
    if (current) {
      await github(`/releases/${current.id}`, 'PATCH', { name, body })
    }
    else {
      await github('/releases', 'POST', {
        tag_name: tag,
        target_commitish: sha,
        name,
        body,
        draft: false,
        prerelease: false
      })
    }
  }
  catch (error) {
    if (!same(await lookup()))
      throw error
    return
  }
  if (!same(await lookup()))
    throw new Error('Release 回读不一致')
}
