import process from 'node:process'
import { cac } from 'cac'
import pkg from '../package.json' with { type: 'json' }
import { checkEnvironment } from './doctor.ts'
import { preview } from './preview.ts'
import { deliver } from './wechat/draft.ts'

const cli = cac(pkg.name)

cli.command('preview', '生成一篇本地预览，保留审核和万事屋记录')
  .option('--topic <topic>', '指定项目名、标题关键词、博客编号或链接')
  .option('--instruction <instruction>', '补充创作要求或修稿意见')
  .option('--resume <dir>', '从中断目录继续，复用已完成阶段')
  .option('--retry-step <token>', '与 --resume 一起使用，允许重发指定创作步骤的请求，可能再次计费')
  .option('--retry-review <round>', '与 --resume 一起使用，允许重发该轮未完成的审核请求，可能再次计费')
  .option('--revise <dir>', '根据之前的预览目录另存修订版')
  .option('--no-roundtable', '跳过万事屋讨论，保留独立审核')
  .action(options => preview(options, console.log))

cli.command('deliver <dir>', '将审核通过的本地预览新建为一篇微信草稿，不发布')
  .action(async (dir: string) => {
    const title = await deliver(dir)
    console.log(`已存入微信草稿箱并回读核对《${title}》`)
  })

cli.command('doctor [group]', '离线检查配置是否齐全，可指定 data、ai、wechat 或 ssh')
  .action((group?: string) => {
    const results = checkEnvironment(group)
    for (const result of results) {
      const status = result.missing.length
        ? `缺少 ${result.missing.join('、')}`
        : '配置齐全'
      console.log(`${result.group}  ${status}`)
    }
    if (results.some(result => result.missing.length)) {
      process.exitCode = 1
    }
  })

cli.help()
cli.version(pkg.version)

try {
  const { args, options } = cli.parse(process.argv, { run: false })
  if (cli.matchedCommand) {
    await cli.runMatchedCommand()
  }
  else if (!options.help && !options.version) {
    if (args.length) {
      console.error('未知命令，请查看帮助。')
      process.exitCode = 1
    }
    cli.outputHelp()
  }
}
catch (error) {
  console.error(error instanceof Error
    ? error.message
    : '命令执行失败')
  process.exitCode = 1
}
