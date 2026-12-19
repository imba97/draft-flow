import type { Options } from './editor/compose.ts'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { compose } from './editor/compose.ts'
import { createModel } from './editor/model.ts'
import { render } from './render/preview.ts'

export async function preview(options: Options, log: (message: string) => void) {
  const call = createModel()
  const root = resolve('out')
  await mkdir(root, { recursive: true })
  const out = await mkdtemp(join(root, `${new Date().toISOString().slice(0, 10)}-`))
  log(`本次输出目录 ${out}`)
  const edition = await compose({ out, call, log }, options)
  if (!edition)
    return

  await render(edition, out)
  for (const warning of edition.warnings)
    console.warn(warning)
  log(`本地预览 ${join(out, 'preview.html')}`)
  if (!edition.reviews.at(-1)?.pass)
    throw new Error('审核未通过，请在预览中查看需核对的内容')
}
