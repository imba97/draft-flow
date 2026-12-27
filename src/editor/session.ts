import type { StageContext } from '@ci-kit/pipeline'
import type { Meter } from '@ci-kit/review'
import type { TextCaller } from '@ci-kit/roundtable'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ConfirmedFailure } from '@ci-kit/pipeline'
import { checkpoint, InvalidCheckpoint, loadCheckpoint } from './checkpoint.ts'
import { InvalidToolResponse } from './model.ts'
import { interruption } from './pipeline.ts'
import { track } from './usage.ts'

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
  const measured = track(model, ({ requests, input, output }) => {
    metrics.calls += requests ?? 0
    metrics.inputTokens += input ?? 0
    metrics.outputTokens += output ?? 0
  })
  return async (options) => {
    try {
      return await measured(options)
    }
    catch (error) {
      metrics.failedCalls++
      throw error
    }
  }
}

export async function journal(out: string, model: TextCaller, log: (message: string) => void, warnings: string[], stage?: StageContext) {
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
  // 创作步骤依次执行。并发的审核批次和圆桌发言各自管理请求状态。
  let active: Meter | undefined
  const measured = meter(model, metrics)
  const call: TextCaller = options => active
    ? track(measured, active)(options)
    : measured(options)

  async function execute<T>(name: string, path: string, work: () => Promise<T>) {
    if (!stage || name.startsWith('review-'))
      return work()
    if (name.startsWith('meeting-')) {
      active = stage.usage
      try {
        return await work()
      }
      finally {
        active = undefined
      }
    }
    const readOnly = ['candidates', 'sources', 'catalog'].includes(name) || name.startsWith('catalog-')
    let output: { value: T } | undefined
    let failure: unknown
    try {
      await stage.step(name, {
        effect: readOnly ? 'read' : 'paid',
        input: name,
        validate: () => existsSync(path)
      }, async (ctx) => {
        let started = false
        active = use => ctx.usage(use)
        active.started = async () => {
          started = true
        }
        try {
          output = { value: await work() }
          return null
        }
        catch (error) {
          failure = error
          if (!readOnly && !started)
            throw new ConfirmedFailure()
          throw error
        }
        finally {
          active = undefined
        }
      })
    }
    catch (error) {
      if (failure instanceof InvalidToolResponse)
        log(failure.message)
      const blocked = interruption(error)
      throw blocked === error
        ? failure ?? error
        : blocked
    }
    if (!output)
      throw new InvalidCheckpoint(name)
    return output.value
  }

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
      const result = await execute(name, join(dir, file), async () => {
        const value = await run()
        await save(dir, file, checkpoint(name, value))
        return value
      })
      ok = true
      return result
    }
    catch (error) {
      throw interruption(error)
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
  function hasStep(name: string) {
    return existsSync(join(dir, `${name}.json`))
  }
  return { step, call, metrics, hasStep }
}
