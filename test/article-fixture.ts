import type { Article } from '../src/editor/article.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'

const dirs: string[] = []
export async function temp() {
  const dir = await mkdtemp(join(tmpdir(), 'draft-flow-'))
  dirs.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true })
})

export const sources = [
  {
    id: 'S1',
    title: '笔记',
    url: 'https://imba97.com/post/821',
    body: '本地启动服务，日志通过隧道传输。'
  }
]
export const article: Article = {
  title: '一条日志的去向',
  summary: '聊聊日志上报',
  cover: ['临时日志', '去了哪里'],
  body: `${'用手机发出一条测试日志。'.repeat(10)}\n\n[[figure]]\n\n打开面板。`,
  figure: {
    title: '手机到本机',
    kind: 'flow',
    steps: [
      { label: '发送', detail: '请求' },
      { label: '接收', detail: '面板' }
    ],
    sources: ['S1']
  },
  evidence: [
    { claim: '本地启动', source: 'S1', quote: '本地启动服务' },
    { claim: '通过隧道', source: 'S1', quote: '日志通过隧道传输' }
  ],
  changes: []
}

export function checked(prompt: string) {
  const { scope } = JSON.parse(prompt) as { scope: string[] }
  return Object.fromEntries(scope.map(id => [id, []]))
}
