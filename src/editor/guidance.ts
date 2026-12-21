import { readdirSync, readFileSync } from 'node:fs'

type Stage = 'select' | 'outline' | 'body' | 'metadata' | 'review'
export function preferences(stage: Stage) {
  const profile = readFileSync('content-hub/writing/author-preferences.md', 'utf8')
  const sections = profile.split(/(?=^## )/m).filter(section => section.match(/<!-- stages: ([a-z ]+) -->/)?.[1]?.split(' ').includes(stage))
  if (!sections.length)
    throw new Error('缺少阶段写作偏好')
  return sections.join('\n').replace(/<!-- stages: [a-z ]+ -->\n/g, '')
}

// 只从本地模板表中选择，模型返回值不参与路径拼接。
const templates = readdirSync('content-hub/topics').filter(name => name.endsWith('.md') && name !== 'README.md').map((file) => {
  const body = readFileSync(`content-hub/topics/${file}`, 'utf8')
  const [name, summary] = body.trim().split(/\n+/)
  return {
    name: name!.replace(/^# /, ''),
    summary,
    body
  }
})
export const directions = templates.map(({ name, summary }) => ({ name, summary }))
export function guide(name?: string) {
  return templates.find(t => t.name === name)?.body
}
