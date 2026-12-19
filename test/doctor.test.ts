import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { checkEnvironment } from '../src/doctor.ts'

it('只检查指定分组，缺少本地文件时允许 initx 注入', () => {
  const env = { WX_APP_ID: 'example', WX_APP_SECRET: 'test-only' }
  const results = checkEnvironment('wechat', 'missing-directory', env)
  expect(results).toEqual([
    { group: 'wechat', missing: [] }
  ])
})

it('进程环境优先，空值只报告字段名称', ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'draft-flow-doctor-'))
  onTestFinished(() => rmSync(dir, { recursive: true }))
  writeFileSync(join(dir, '.env.wechat'), 'WX_APP_ID=example\nWX_APP_SECRET=test-only\n')

  const results = checkEnvironment('wechat', dir, { WX_APP_SECRET: ' ' })
  expect(results).toEqual([
    {
      group: 'wechat',
      missing: ['WX_APP_SECRET']
    }
  ])
})

it('拒绝把未知分组作为本地路径读取', () => {
  expect(() => checkEnvironment('../other')).toThrow(/可用配置组/)
})
