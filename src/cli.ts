import process from 'node:process'
import { cac } from 'cac'
import { name, version } from '../package.json' with { type: 'json' }
import { checkEnvironment } from './doctor.ts'

const cli = cac(name)

cli.command('doctor [group]', '离线检查配置是否齐全，可指定 ai、wechat 或 ssh')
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
cli.version(version)

try {
  const { args, options } = cli.parse(process.argv, { run: false })
  if (cli.matchedCommand) {
    cli.runMatchedCommand()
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
