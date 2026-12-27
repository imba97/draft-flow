import type { Options } from './editor/compose.ts'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { compose } from './editor/compose.ts'
import { createModel } from './editor/model.ts'
import { reviewReport } from './editor/report.ts'
import { read, save } from './editor/session.ts'
import { render } from './render/preview.ts'

export async function preview(options: Options, log: (message: string) => void) {
  const { retryReview, retryStep } = options
  if (retryStep !== undefined && (!options.resume || retryReview !== undefined || !/^[a-f\d-]{36,64}$/.test(retryStep)))
    throw new Error('--retry-step 仅用于 --resume，须提供单个中断标识')
  if (retryReview !== undefined && (!options.resume || ![1, 2, 3].includes(retryReview)))
    throw new Error('--retry-review 仅用于 --resume，轮次为 1 到 3')
  const call = createModel()
  const root = resolve('out')
  await mkdir(root, { recursive: true })
  if (options.resume && (options.topic || options.instruction || options.revise || options.roundtable === false))
    throw new Error('--resume 沿用原任务设置，不能同时修改创作参数')
  const out = options.resume
    ? resolve(options.resume)
    : await mkdtemp(join(root, `${new Date().toISOString().slice(0, 10)}-`))
  if (options.resume) {
    if (existsSync(join(out, 'wechat.json')) || existsSync(join(out, 'complete.json')))
      throw new Error('该任务已经结束或已投递，不可覆盖')
    options = {
      ...await read(out, 'options.json'),
      retryReview,
      retryStep
    }
  }
  else {
    await save(out, 'options.json', options)
  }
  log(`本次输出目录 ${out}`)
  const edition = await compose({ out, call, log }, options)
  if (!edition)
    return

  await reviewReport(out, edition.reviews)
  await render(edition, out)
  for (const warning of edition.warnings)
    console.warn(warning)
  log(`本地预览 ${join(out, 'preview.html')}`)
  if (edition.reviews.at(-1)?.hash)
    await save(out, 'complete.json', { pass: edition.reviews.at(-1)?.pass })
  if (!edition.reviews.at(-1)?.pass)
    throw new Error('审核未通过，请在预览中查看需核对的内容')
}
