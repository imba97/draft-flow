import { expect, it } from 'vitest'
import { locate, reviseParts } from '../src/editor/revise.ts'
import { article, sources } from './article-fixture.ts'

it('局部修订仅提交请求字段，保留原稿的全部其他内容', async () => {
  const issue = {
    id: '用途',
    number: 'R1-1',
    target: '标题',
    severity: '修订' as const,
    reason: '缺对象',
    fix: '增加设备'
  }
  const task = {
    previous: article,
    outline: {
      genre: '工具分享' as const,
      sections: [],
      gap: '',
      target: [800, 1200]
    },
    sources,
    angle: '设备日志',
    review: {
      hash: 'x',
      coreGap: null,
      changes: [],
      note: '修改标题',
      pass: false,
      round: 1,
      issues: [issue],
      resolved: []
    }
  }
  const scope = locate(task)!
  const result = await reviseParts(async ({ schema }) => {
    expect(Object.keys(schema!.properties)).toEqual(['title'])
    return {
      value: '',
      structured: { title: '手机日志的去向' },
      model: 'test',
      provider: 'test'
    }
  }, task, scope)
  expect(result).toEqual({
    ...article,
    title: '手机日志的去向',
    changes: ['R1-1 修订标题']
  })
  issue.target = '图1'
  expect(Object.keys(locate(task)!.shape)).toEqual(['diagram0'])
  issue.target = '用手机发出一条测试日志'
  expect(locate(task)).toBeUndefined()
  issue.target = '单独一段的内容'
  task.previous = { ...article, body: `${article.body}\n\n单独一段的内容` }
  expect(Object.keys(locate(task)!.shape)).toEqual(['paragraph3'])
  task.previous = { ...article, body: `${article.body}\n\n~~~js\nfirst\n\n单独一段的内容\n\nlast\n~~~` }
  expect(locate(task)).toBeUndefined()
})
