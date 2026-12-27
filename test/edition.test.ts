import type { TextCaller } from '@ci-kit/roundtable'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileStore, readReport } from '@ci-kit/pipeline'
import { expect, it } from 'vitest'
import { compose } from '../src/editor/compose.ts'
import { render } from '../src/render/preview.ts'
import { article, checked, temp } from './article-fixture.ts'
import { plan, reply } from './research-fixture.ts'

it('博客选题到本地预览包含两场圆桌和技术图，同一目录重跑不增加调用', async () => {
  const out = await temp()
  const blog = {
    title: '日志笔记',
    url: 'https://imba97.com/post/821',
    body: '本地启动服务。\n日志通过隧道传输。\n'.repeat(32)
  }
  const body = [
    '我在手机上打开调试页面，向本地服务发了一条日志。'.repeat(36),
    '[[figure]]',
    '测试日志通过隧道传到本机，我在浏览器面板里看到了请求。'.repeat(26)
  ].join('\n\n')
  let requests = 0
  const call: TextCaller = async ({ schema, prompt, system }) => {
    requests++
    const fields = schema?.properties
    if (!fields) {
      const value = system?.includes('只返回完整 Markdown 正文')
        ? body
        : '先看看委托再说！'
      return {
        ...reply({}),
        value
      }
    }
    if (fields.index)
      return reply({ index: 0, angle: '手机日志', reason: '有原文' })
    if (fields.questions) {
      return reply({
        questions: ['日志传输'],
        indices: []
      })
    }
    if (fields.genre)
      return reply({ genre: plan.genre, sections: plan.sections, gap: '' })
    if (fields.coverage) {
      return reply({
        issues: [],
        resolved: [],
        coreGap: null,
        note: '引用核实',
        coverage: checked(prompt)
      })
    }
    if (fields.title) {
      return reply({
        title: article.title,
        cover: article.cover,
        summary: article.summary,
        figures: [article.figure],
        evidence: article.evidence.map(({ claim }, index) => ({
          claim,
          quoteIds: [`S1-Q${index + 1}`]
        }))
      })
    }
    throw new Error('未预期的请求')
  }
  const run = () => compose({
    out,
    call,
    log: () => {},
    batch: {
      candidates: [
        {
          id: 'blog-821',
          title: blog.title,
          summary: '手机日志',
          blog
        }
      ],
      counts: { blogs: 1, projects: 0, repos: 0 },
      warnings: []
    }
  }, {})
  const edition = await run()
  expect(edition?.meetings.map(m => m.lines.length)).toEqual([15, 15])
  expect(edition?.reviews.map(r => r.pass)).toEqual([true])
  expect(edition?.metrics.calls).toBe(36)
  const report = await readReport(fileStore(join(out, 'pipeline')), 'draft-flow', 'edition', 1)
  expect(report?.usage.requests).toBe(36)
  await render(edition!, out)
  const page = await readFile(join(out, 'preview.html'), 'utf8')
  expect(page).toContain(article.title)
  expect(page).toContain('images/figure.png')
  expect((await run())?.article).toEqual(edition?.article)
  expect(requests).toBe(36)
})
