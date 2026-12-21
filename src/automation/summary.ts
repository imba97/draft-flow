import { appendFileSync } from 'node:fs'
import process from 'node:process'

// 仅传入固定文案、编号和统计值，避免将素材和异常原文写入公开摘要。
export function report(...args: unknown[]) {
  const text = args.join(' ')
  process.stdout.write(`${text}\n`)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${text}\n`)
}
