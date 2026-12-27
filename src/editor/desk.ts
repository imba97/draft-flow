import type { TextCaller } from '@ci-kit/roundtable'
import type { journal } from './session.ts'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inspectRoundtable, resumeRoundtable, runRoundtable } from '@ci-kit/roundtable'
import { InvalidCheckpoint } from './checkpoint.ts'
import { save } from './session.ts'

export const banner = 'https://raw.githubusercontent.com/cikit-js/ci-kit/main/.github/assets/yorozuya-roundtable.png'

const briefs = {
  material: '今天翻的是 imba久期 的选题素材。围绕这堆博客和项目里最招人吐槽的细节聊到底。每次保持短句，别替编辑选题、列建议或安排任务。',
  article: '今天读的是 imba久期 的公众号稿子。围绕稿子里的原话、例子和图互相拆台，吐槽到底。每次保持短句，别给审稿结论、建议清单或行动安排。'
}

export type Stage = keyof typeof briefs
export interface Line { name: string, content: string }

export interface Meeting {
  title: string
  stage: Stage
  lines: Line[]
  status: string
}

class PendingTurn extends Error {}

export async function openDesk(
  out: string,
  call: TextCaller,
  step: Awaited<ReturnType<typeof journal>>['step'],
  log: (message: string) => void,
  warnings: string[],
  enabled = true
) {
  const meetings: Meeting[] = []
  const dir = join(out, 'roundtable')
  await mkdir(dir, { recursive: true })

  async function meeting(stage: Stage, input: unknown) {
    if (!enabled)
      return []
    log(stage === 'material'
      ? '万事屋正在翻素材'
      : '万事屋正在读初稿')
    try {
      const result = await step(`meeting-${stage}`, () => discuss(stage, input, dir, call))
      meetings.push(result)
      await save(dir, 'sessions.json', meetings)
      if (!result.lines.length)
        warnings.push(`圆桌 ${stage} 未收到有效发言`)
      log(`圆桌收到 ${result.lines.length} 条发言`)
      return result.lines
    }
    catch (error) {
      if (error instanceof InvalidCheckpoint)
        throw error
      warnings.push(error instanceof PendingTurn
        ? error.message
        : `圆桌 ${stage} 暂不可用，本次跳过`)
      return []
    }
  }

  return { meetings, meeting }
}

async function conversation(stage: Stage, topic: string, input: unknown, outDir: string, callText: TextCaller) {
  const options = {
    configDir: 'content-hub/roundtable/desk',
    topic,
    brief: briefs[stage],
    context: JSON.stringify(input),
    ai: { timeoutMs: 45000, retries: 0 },
    callText
  }
  const runDir = join(outDir, stage)
  if (!existsSync(runDir))
    return (await runRoundtable({ ...options, outDir, runId: stage })).summary
  const restore = { ...options, runDir }
  const check = await inspectRoundtable(restore)
  if (check.status === 'completed')
    return check.summary
  if (check.status === 'blocked')
    throw new PendingTurn(`圆桌 ${stage} 存在结果未知的请求，本次跳过，不重发`)
  return (await resumeRoundtable(restore)).summary
}

export async function discuss(stage: Stage, input: unknown, out: string, call: TextCaller) {
  const title = stage === 'material'
    ? '素材吐槽'
    : '成稿吐槽'
  const result = await conversation(stage, title, input, out, call)
  const lines: Line[] = result.conversation.map(({ name, content }) => ({
    name,
    content: content.replace(/\s+/g, ' ').trim()
  }))
  const transcript = lines.map(s => `**${s.name}** ${s.content}`).join('\n\n')
  const md = `# 万事屋 · ${title}\n\n![万事屋圆桌](${banner})\n\n${transcript || '本次未收到有效发言。'}\n`
  await writeFile(join(out, `${stage}.md`), md)
  return {
    stage,
    title,
    lines,
    status: result.status,
    calls: result.metrics.requests
  }
}
