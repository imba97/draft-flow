import type { TextCaller } from '@ci-kit/roundtable'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkpoint, InvalidCheckpoint, loadCheckpoint } from './checkpoint.ts'

export async function save(out: string, file: string, value: unknown) {
  const path = join(out, file)
  await writeFile(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`)
  await rename(`${path}.tmp`, path)
}

export async function read(out: string, file: string) {
  return JSON.parse(await readFile(join(out, file), 'utf8'))
}

export interface Usage {
  calls: number
  failedCalls: number
  inputTokens: number
  outputTokens: number
}
interface Metrics extends Usage {
  elapsedMs: number
  stages: { name: string, ok: boolean, duration: number, calls: number, inputTokens?: number, outputTokens?: number, failedCalls?: number, warnings?: string[] }[]
}

export function meter(model: TextCaller, metrics: Usage): TextCaller {
  return async (options) => {
    metrics.calls++
    try {
      const result = await model(options)
      metrics.inputTokens += result.usage?.input ?? 0
      metrics.outputTokens += result.usage?.output ?? 0
      return result
    }
    catch (error) {
      metrics.failedCalls++
      throw error
    }
  }
}

export async function journal(out: string, model: TextCaller, log: (message: string) => void, warnings: string[]) {
  const dir = join(out, 'checkpoints')
  await mkdir(dir, { recursive: true })
  const metrics: Metrics = existsSync(join(out, 'metrics.json'))
    ? await read(out, 'metrics.json')
    : {
        calls: 0,
        failedCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        elapsedMs: 0,
        stages: []
      }
  const call = meter(model, metrics)
  async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
    const file = `${name}.json`
    if (existsSync(join(dir, file))) {
      const prior = metrics.stages.find(s => s.name === name && s.ok)
      warnings.push(...(prior?.warnings ?? []))
      try {
        const value = loadCheckpoint(name, await read(dir, file)) as T
        log(`复用已完成阶段 · ${name}`)
        return value
      }
      catch (error) {
        if (error instanceof SyntaxError)
          throw new InvalidCheckpoint(name)
        throw error
      }
    }
    const warningCount = warnings.length
    const start = Date.now()
    const { calls, inputTokens, outputTokens, failedCalls } = metrics
    let ok = false
    try {
      const result = await run()
      await save(dir, file, checkpoint(name, result))
      ok = true
      return result
    }
    finally {
      const duration = Date.now() - start
      metrics.elapsedMs += duration
      metrics.stages.push({
        name,
        ok,
        duration,
        calls: metrics.calls - calls,
        inputTokens: metrics.inputTokens - inputTokens,
        outputTokens: metrics.outputTokens - outputTokens,
        failedCalls: metrics.failedCalls - failedCalls,
        warnings: warnings.length > warningCount
          ? warnings.slice(warningCount)
          : undefined
      })
      await save(out, 'metrics.json', metrics)
      if (!ok)
        log(`阶段中断 · ${name}，可使用 --resume 从此处继续`)
    }
  }
  return { step, call, metrics }
}
