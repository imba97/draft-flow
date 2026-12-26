import { expect, it } from 'vitest'
import { staleTimeIssues } from '../src/dates.ts'

const source = {
  title: '开发随笔',
  url: 'https://imba97.com/post/809',
  publishedOn: '2025-11-18',
  body: '最近几个月的工作中，开始接触公司的更多项目。今年有过几次重构。'
}

it('在旧句前面拼上原文年份，仍然应当修改过期的近况', () => {
  const issues = staleTimeIssues('2025 年 11 月写这篇文章时，我最近几个月开始接触更多项目。', [source], '2026-12-19')
  expect(issues[0]).toContain('最近几个月')
  expect(issues[0]).toContain(source.publishedOn)
})

it('旧博客相对年数不照搬，保留引用、时长和明确的参照时间', () => {
  const materials = [
    { ...source, body: '这是一个四年前的项目' }
  ]
  expect(staleTimeIssues('这是一个四年前的项目', materials, '2026-12-19')[0]).toContain('四年前')
  expect(staleTimeIssues('当时项目已经写了四年。原话是“这是一个四年前的项目”', materials, '2026-12-19')).toEqual([])
})

it('按写稿时的年月判断，保留当年仍然准确的时间词', () => {
  expect(staleTimeIssues('今年有过几次重构', [source], '2025-12-01')).toEqual([])
  expect(staleTimeIssues('今年有过几次重构', [source], '2026-01-01')).toHaveLength(1)
  expect(staleTimeIssues('之前接触过两个老项目', [source], '2026-12-19')).toEqual([])
})

it('原样引用、缺日期和原文没有的说法留给事实审核', () => {
  const quoted = '2025 年的原话“最近几个月”\n\n> 今年有过几次重构'
  expect(staleTimeIssues(quoted, [source], '2026-12-19')).toEqual([])
  expect(staleTimeIssues('今年', [
    { ...source, publishedOn: undefined }
  ], '2026-12-19')).toEqual([])
  expect(staleTimeIssues('去年写过这篇文章', [source], '2026-12-19')).toEqual([])
})
