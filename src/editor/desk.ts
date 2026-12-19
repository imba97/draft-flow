import type { TextCaller } from '@ci-kit/roundtable'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runRoundtable } from '@ci-kit/roundtable'

export const banner = 'https://raw.githubusercontent.com/cikit-js/ci-kit/main/.github/assets/yorozuya-roundtable.png'

const briefs = {
  material: '看完这些候选，你想追问作者什么？挑出一个最能讲故事的具体矛盾，互相拆台，别替作者编故事。',
  article: '读正文和配图方案，吐槽哪一句像广告，哪一步说不清，哪一处把假设写成了事实。也聊聊看完到底会不会用。'
}

export type Stage = keyof typeof briefs
export interface Line { name: string, content: string }

export async function discuss(stage: Stage, input: unknown, out: string, call: TextCaller) {
  const title = stage === 'material'
    ? '素材吐槽'
    : '成稿吐槽'
  let calls = 0
  const turns = new Map<string, number>()
  const result = await runRoundtable({
    configDir: '.ci-kit/roundtable/desk',
    outDir: join(out, stage),
    topic: title,
    brief: briefs[stage],
    context: JSON.stringify(input),
    callText: async (options) => {
      if (++calls > 15)
        throw new Error('本场发言预算用完')
      // 三席并发开场，先留两轮给彼此接话，再开放收尾工具。
      const seat = options.system ?? ''
      const turn = (turns.get(seat) ?? 0) + 1
      turns.set(seat, turn)
      const closing = turn >= 3
      const direction = closing
        ? '用 finish_speaking 留下一句收尾的梗。'
        : '还没到收尾时间。只说一句口语对白，禁止给出工具名、JSON、旁白或总结。先接住另一人的具体话头，没人开口时从自己的角度起个头。'
      return call({
        ...options,
        terminalTool: closing ? options.terminalTool : undefined,
        prompt: `${options.prompt}\n\n${direction}`,
        timeoutMs: 45000
      })
    }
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
    calls: Math.min(15, calls)
  }
}
