import type { StageContext } from '@ci-kit/pipeline'
import type { Execution } from '@ci-kit/review'
import { join } from 'node:path'
import { definePipeline, defineStage, fileStore, PipelineError } from '@ci-kit/pipeline'
import { pipelineExecution } from '@ci-kit/review/pipeline'

export interface RetryOptions {
  retryReview?: number
  retryStep?: string
}

export interface Runtime {
  stage: StageContext
  execution: Execution
}

export class InterruptedStep extends Error {}

export function interruption(error: unknown) {
  if (!(error instanceof PipelineError) || !error.recovery)
    return error
  const round = error.path?.match(/^compose\/review-([1-3])$/)?.[1]
  const flag = round
    ? `--retry-review ${round}`
    : `--retry-step ${error.recovery}`
  return new InterruptedStep(`${error.path} 有未完成的请求。核对用量后，如接受再次计费，可在 --resume 时加 ${flag}。`)
}

export async function runEditor<T>(out: string, options: RetryOptions, edit: (runtime: Runtime) => Promise<T>) {
  const store = fileStore(join(out, 'pipeline'))
  // 稿件和本地预览由项目保存，Pipeline 只管理付费步骤和审核批次。
  let completed: { value: T } | undefined
  let failure: unknown
  const compose = defineStage({
    name: 'compose',
    effect: 'paid',
    cache: false,
    stepsOnly: true,
    async run(stage) {
      const execution = pipelineExecution(stage, {
        store,
        confirmRetry: pending => pending.path === `compose/review-${options.retryReview}`
      })
      try {
        completed = { value: await edit({ stage, execution }) }
        return null
      }
      catch (error) {
        failure = error
        throw error
      }
    }
  })
  const flow = definePipeline({
    name: 'draft-flow',
    stages: [compose]
  })
  try {
    await flow.run({
      runId: 'edition',
      store,
      retry: options.retryStep
        ? [options.retryStep]
        : []
    })
  }
  catch (error) {
    // 编辑可能已留下未通过的预览，步骤队列仍会向 Pipeline 报告中断。
    if (!completed || !(error instanceof PipelineError) || !error.path?.startsWith('compose/'))
      throw interruption(failure ?? error)
  }
  return completed!.value
}
