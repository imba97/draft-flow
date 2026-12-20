import type { TextCaller } from '@ci-kit/roundtable'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runRoundtable } from '@ci-kit/roundtable'

export const banner = 'https://raw.githubusercontent.com/cikit-js/ci-kit/main/.github/assets/yorozuya-roundtable.png'

const briefs = {
  material: '今天翻的是 imba久期 的选题素材。围绕这堆博客和项目里最招人吐槽的细节聊到底。每次保持短句，别替编辑选题、列建议或安排任务。',
  article: '今天读的是 imba久期 的公众号稿子。围绕稿子里的原话、例子和图互相拆台，吐槽到底。每次保持短句，别给审稿结论、建议清单或行动安排。'
}

export type Stage = keyof typeof briefs
export interface Line { name: string, content: string }

export function createDeskCaller(call: TextCaller): TextCaller {
  const turns = new Map<string, number>()
  let opening: Promise<string> | undefined
  return async (options) => {
    const seat = options.system ?? ''
    const turn = (turns.get(seat) ?? 0) + 1
    turns.set(seat, turn)
    const closing = turn >= 5
    // ci-kit 同时启动三个席位。按 seats 文件名顺序让首席先开口，
    // 另外两人的首轮提示此时已经生成，需补上银时刚说的那句。
    const firstLine = turn === 1 && opening
      ? await opening
      : ''
    const reply = call({
      ...options,
      terminalTool: closing
        ? options.terminalTool
        : undefined,
      prompt: firstLine
        ? `${options.prompt}\n\n## 刚才的开场白\n\n坂田银时：${firstLine}`
        : options.prompt,
      timeoutMs: 45000
    })
    opening ??= reply.then(result => result.value.trim(), () => '')
    const result = await reply
    // 每席四次接话和一次收尾。模型直接回台词时也保留这句，并结束该席。
    if (closing && !result.structured) {
      return {
        ...result,
        structured: { speech: result.value }
      }
    }
    return result
  }
}

export async function discuss(stage: Stage, input: unknown, out: string, call: TextCaller) {
  const title = stage === 'material'
    ? '素材吐槽'
    : '成稿吐槽'
  const result = await runRoundtable({
    configDir: 'content-hub/roundtable/desk',
    outDir: join(out, stage),
    topic: title,
    brief: briefs[stage],
    context: JSON.stringify(input),
    callText: createDeskCaller(call)
  })
  const lines: Line[] = result.record.statements.flatMap((s) => {
    const content = s.content.replace(/\s+/g, ' ').trim()
    return s.status === 'completed' && content
      ? [
          { name: s.name, content }
        ]
      : []
  })
  const transcript = lines.map(s => `**${s.name}** ${s.content}`).join('\n\n')
  const md = `# 万事屋 · ${title}\n\n![万事屋圆桌](${banner})\n\n${transcript || '本次未收到有效发言。'}\n`
  await writeFile(join(out, `${stage}.md`), md)
  return {
    stage,
    title,
    lines,
    status: result.status,
    calls: result.used
  }
}
