import { Buffer } from 'node:buffer'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, vi } from 'vitest'

const dirs: string[] = []

export async function temp() {
  const dir = await mkdtemp(join(tmpdir(), 'flow-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(dirs.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

export const repo = 'https://github.com/example/project'
export const sources = [
  {
    id: 'S1',
    title: '说明',
    url: repo,
    body: '浏览器侧边栏里查看结果。\n可指定读取文件。'
  }
]
export const context = { sources, angle: '从文件查看结果' }
export const plan = {
  genre: '软件介绍' as const,
  gap: '',
  sections: [
    {
      focus: '用法',
      sources: ['S1'],
      words: 1200
    }
  ],
  target: [1200, 2000]
}

export function reply(structured: Record<string, unknown>) {
  return {
    provider: 'test',
    model: 'demo',
    value: '',
    structured,
    usage: { input: 11, output: 5 }
  }
}
export function api(value: string) {
  return Response.json({
    encoding: 'base64',
    content: Buffer.from(value).toString('base64')
  })
}
