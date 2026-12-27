import type { AiResult } from '@ci-kit/ai'
import type { Meter } from '@ci-kit/review'
import type { TextCaller } from '@ci-kit/roundtable'
import { isAiError } from '@ci-kit/ai'

export function track(call: TextCaller, record: Meter): TextCaller {
  function account(reply?: Pick<AiResult<string>, 'usage' | 'metrics'>) {
    record({
      requests: reply?.metrics?.requests ?? 1,
      input: reply?.usage?.input ?? 0,
      output: reply?.usage?.output ?? 0,
      unknown: !(reply?.metrics?.usageComplete ?? reply?.usage)
    })
  }
  return async (options) => {
    try {
      const reply = await call({
        ...options,
        async onRequest(event) {
          if (event.type === 'started')
            await record.started?.(event.id)
          if (event.type === 'completed')
            record.completed?.(event.id)
          await options.onRequest?.(event)
        }
      })
      account(reply)
      return reply
    }
    catch (error) {
      account(isAiError(error)
        ? error
        : undefined)
      throw error
    }
  }
}
