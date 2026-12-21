import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { publish } from '../src/automation/publish.ts'
import { report } from '../src/automation/summary.ts'

try {
  const receipt = JSON.parse(await readFile(join(process.env.RUNNER_TEMP!, 'draft-flow-release.json'), 'utf8'))
  await publish(receipt, process.env.GH_TOKEN!)
  report(`Release 已发布并回读核对 https://github.com/imba97/draft-flow/releases/tag/${receipt.tag_name}`)
}
catch {
  report('Release 未确认，微信投递与台账不受影响。请检查权限和标签，只重试失败的归档任务。')
  process.exitCode = 1
}
