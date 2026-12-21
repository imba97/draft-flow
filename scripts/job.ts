import process from 'node:process'
import { job } from '../src/automation/job.ts'
import { report } from '../src/automation/summary.ts'

const stage = process.argv[2]!
try {
  await job(stage)
}
catch (error) {
  // 运行日志只保留阶段和固定错误类型，禁止泄露模型输出、远端响应及认证信息。
  const message = error instanceof Error
    ? error.message
    : ''
  const reason = /^(?:数据仓库操作失败 [\w-]+|GitHub Issue 请求失败 \d+|远程台账已变化，停止并重新核对|台账已有同名稿件|审核中断|待核对编号不匹配|找不到可补发的创作记录|无法确认草稿不存在|所有线上素材来源均不可用|没有匹配的素材，请尝试项目名、博客编号或标题关键词|文本模型调用失败（\w+）)$/.test(message)
    ? message
    : '检查配置、资料或服务状态'
  report('任务中断', stage, reason, '涉及投递时先核对微信，再恢复任务')
  process.exitCode = 1
}
