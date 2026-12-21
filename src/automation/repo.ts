import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { readGroup } from '../doctor.ts'

export const repo = 'imba97/draft-flow-data'
export const base = `https://github.com/${repo}`
const remote = `${base}.git`
export const endpoint = `https://api.github.com/repos/${repo}`

export function dataToken() {
  const token = (process.env.DRAFT_FLOW_DATA_TOKEN ?? readGroup('.env').DRAFT_FLOW_DATA_TOKEN)?.trim()
  if (!token)
    throw new Error('缺少数据仓库配置')
  return token
}

// 不检出数据仓库，不执行仓库内容。仅对象写入，分支推进失败时停止。
export interface Store {
  files: Map<string, string>
  commit: (changes: Map<string, string>, subject: string) => void
}

const managed = /^(?:topics\/TP-\d+\.md|articles\/DF-\d+\.json|state\/delivery\.json|indexes\/(?:topics|articles)\.json|README\.md)$/

// Git 的批量协议按字节计长。按完整对象读取，保留中文、多行内容和文件末尾换行。
export function readBatch(paths: string[], bytes: Buffer) {
  const files = new Map<string, string>()
  let offset = 0
  for (const path of paths) {
    const end = bytes.indexOf(10, offset)
    const header = /^[a-f0-9]+ blob (\d+)$/.exec(bytes.toString('ascii', offset, end))
    if (end < 0 || !header)
      throw new Error('数据仓库对象缺失')
    offset = end + 1
    const next = offset + Number(header[1])
    if (bytes[next] !== 10)
      throw new Error('数据仓库对象不完整')
    files.set(path, bytes.toString('utf8', offset, next))
    offset = next + 1
  }
  if (offset !== bytes.length)
    throw new Error('数据仓库批量响应异常')
  return files
}

export async function withStore<T>(work: (store: Store) => Promise<T>) {
  const token = dataToken()
  const dir = await mkdtemp(join(tmpdir(), 'draft-flow-data-'))
  function git(args: string[], input?: string, network = false) {
    const result = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: dir,
      input,
      timeout: 90000,
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      env: {
        PATH: process.env.PATH,
        https_proxy: process.env.https_proxy ?? process.env.HTTPS_PROXY,
        no_proxy: process.env.no_proxy ?? process.env.NO_PROXY,
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        ...network
          ? {
              GIT_CONFIG_COUNT: '1',
              GIT_CONFIG_KEY_0: `http.${remote}.extraheader`,
              GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`
            }
          : {}
      }
    })
    if (result.status !== 0)
      throw new Error(`数据仓库操作失败 ${args[0]}`)
    return result.stdout
  }
  try {
    git(['init', '-q', '--initial-branch=main'])
    const refs = git([
      'ls-remote',
      remote,
      'HEAD',
      'refs/heads/main'
    ], undefined, true)
    if (refs && !refs.includes('refs/heads/main'))
      throw new Error('数据仓库缺少 main')
    const files = new Map<string, string>()
    let head = ''
    if (refs) {
      git([
        'fetch',
        '--quiet',
        '--depth=1',
        remote,
        'refs/heads/main'
      ], undefined, true)
      head = git(['rev-parse', 'FETCH_HEAD']).trim()
      git(['read-tree', head])
      const paths = git(['ls-tree', '-r', '--name-only', head]).split('\n').filter(path => managed.test(path))
      for (let start = 0; start < paths.length; start += 128) {
        const batch = paths.slice(start, start + 128)
        const query = batch.map(path => `${head}:${path}\n`).join('')
        const bytes = Buffer.from(git(['cat-file', '--batch'], query))
        for (const [path, text] of readBatch(batch, bytes))
          files.set(path, text)
      }
    }
    function commit(changes: Map<string, string>, subject: string) {
      for (const [path, text] of changes) {
        if (files.get(path) === text)
          continue
        if (!managed.test(path))
          throw new Error('数据文件路径不合法')
        const sha = git(['hash-object', '-w', '--stdin'], text).trim()
        git([
          'update-index',
          '--add',
          '--cacheinfo',
          '100644',
          sha,
          path
        ])
      }
      const tree = git(['write-tree']).trim()
      if (head && git(['rev-parse', `${head}^{tree}`]).trim() === tree)
        return
      const next = git([
        '-c',
        'user.name=Draft Flow',
        '-c',
        'user.email=10150208+imba97@users.noreply.github.com',
        'commit-tree',
        tree,
        ...head
          ? ['-p', head]
          : [],
        '-m',
        subject
      ]).trim()
      git([
        'push',
        '--quiet',
        remote,
        `${next}:refs/heads/main`
      ], undefined, true)
      head = next
      for (const [path, text] of changes) files.set(path, text)
    }
    return await work({ files, commit })
  }
  finally { await rm(dir, { recursive: true, force: true }) }
}
