import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { parseEnv } from 'node:util'

const groups = {
  data: ['DRAFT_FLOW_DATA_TOKEN'],
  ai: [
    'AI_TEXT_PROVIDER',
    'AI_TEXT_MODEL',
    'AI_API_KEY',
    'AI_IMAGE_PROVIDER',
    'AI_IMAGE_MODEL',
    'VOLCENGINE_ARK_ACCESS_KEY',
    'VOLCENGINE_ARK_SECRET_KEY'
  ],
  wechat: ['WX_APP_ID', 'WX_APP_SECRET'],
  ssh: [
    'SSH_HOST',
    'SSH_PORT',
    'SSH_USERNAME',
    'SSH_KNOWN_HOSTS',
    'SSH_PUBLIC_KEY',
    'SSH_PRIVATE_KEY'
  ]
}

export function readGroup(path: string) {
  try {
    return parseEnv(readFileSync(path, 'utf8'))
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {}
    }
    throw new Error(`无法读取配置文件 ${path}`)
  }
}

// 只返回缺失项的名称，避免将凭据传给 CLI 输出层。
export function checkEnvironment(
  group?: string,
  cwd = process.cwd(),
  env: NodeJS.ProcessEnv = process.env
) {
  if (group !== undefined && !Object.hasOwn(groups, group)) {
    throw new Error(`可用配置组为 ${Object.keys(groups).join('、')}`)
  }

  return Object.entries(groups)
    .filter(([name]) => group === undefined || group === name)
    .map(([name, keys]) => {
      const local = readGroup(join(cwd, name === 'data'
        ? '.env'
        : `.env.${name}`))
      const missing = keys.filter(key => !(env[key] ?? local[key])?.trim())
      return { group: name, missing }
    })
}
