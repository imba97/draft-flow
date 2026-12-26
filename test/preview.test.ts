import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { compose, save } from '../src/editor/compose.ts'
import { banner } from '../src/editor/desk.ts'
import { render } from '../src/render/preview.ts'
import { article, checked, sources, temp } from './article-fixture.ts'

it('手动修稿保留旧稿，首轮退回后复审通过就停止，允许无正文图', async () => {
  const revise = await temp()
  const out = await temp()
  await save(revise, 'article.json', article)
  const dated = sources.map(s => ({ ...s, publishedOn: '2025-11-18' }))
  await save(revise, 'sources.json', dated)
  const edited = {
    ...article,
    body: article.body.replace('[[figure]]', ''),
    figure: null
  }
  const answers = [
    edited,
    {
      issues: [
        {
          id: '隐去用途',
          severity: '修订',
          target: 'title',
          reason: '标题故意隐去工具用途',
          fix: '改用原题'
        }
      ],
      resolved: [],
      coreGap: null,
      note: '需修订'
    },
    {
      ...edited,
      title: '修改标题',
      changes: ['R1-1 修改标题']
    },
    {
      issues: [],
      resolved: [
        { id: '隐去用途', reason: '标题已说明用途' }
      ],
      coreGap: null,
      note: '已修订'
    }
  ]
  const dates: string[] = []
  const result = await compose({
    out,
    log: () => {},
    call: async ({ prompt, system, schema }) => {
      expect(system).toMatch(/本次写稿日期为 \d{4}-\d{2}-\d{2}/)
      expect(schema?.properties).toHaveProperty(answers.length % 2 === 0
        ? 'body'
        : 'resolved')
      const input = JSON.parse(prompt)
      if (answers.length === 2)
        expect(input.review.issues[0].reason).toContain('标题故意隐去工具用途')
      if (answers.length === 1) {
        expect(input.previous.issues[0].number).toBe('R1-1')
        expect(input.previousArticle.title).toBe(article.title)
        expect(Object.keys(input.article)).toEqual(['title'])
      }
      dates.push(input.sources[0].publishedOn)
      return {
        value: '',
        structured: input.scope
          ? {
              ...answers.shift(),
              coverage: checked(prompt)
            }
          : answers.shift(),
        provider: 'mock',
        model: 'test'
      }
    }
  }, { revise, instruction: '去掉图', roundtable: false })
  expect(dates).toEqual(Array.from({ length: 4 }).fill('2025-11-18'))
  expect(result?.sources).toEqual(dated)
  expect(result?.meetings).toHaveLength(0)
  expect(result?.article.author).toBe('imba久期BOT')
  expect(result?.article.title).toBe('修改标题')
  expect(result?.reviews.map(r => r.pass)).toEqual([false, true])
  expect(JSON.parse(await readFile(join(revise, 'article.json'), 'utf8'))).toEqual(article)
  await render(result!, out)
  const page = await readFile(join(out, 'preview.html'), 'utf8')
  expect(page).toContain('wechat.html')
  expect(await readFile(join(out, 'wechat.html'), 'utf8')).toContain('延伸阅读')
  expect(page).toContain('imba久期BOT')
  expect(await readFile(join(out, 'article.md'), 'utf8')).toContain('imba久期BOT')
  for (const file of ['draft.json', 'article.json'])
    expect(JSON.parse(await readFile(join(out, file), 'utf8')).author).toBe('imba久期BOT')
  expect(page).not.toContain('images/figure.png')
  expect(page).not.toContain(banner)
})

it('编辑服务中断时留下可以重新修订的未审核稿', async () => {
  const revise = await temp()
  const out = await temp()
  await save(revise, 'article.json', article)
  await save(revise, 'sources.json', sources)
  const result = await compose({
    out,
    log: () => {},
    call: async () => { throw new Error('文本模型回复不完整') }
  }, { revise, instruction: '试改', roundtable: false })
  expect(result?.reviews.at(-1)?.pass).toBe(false)
  expect(result?.warnings).toHaveLength(1)
  expect(JSON.parse(await readFile(join(out, 'article.json'), 'utf8'))).toEqual({ ...article, author: 'imba久期BOT' })
})

it('预览中隔离内部审核和圆桌，正文只用本地图，横幅只用 ci-kit 地址', async () => {
  const transcript = await temp()
  await mkdir(join(transcript, 'roundtable'))
  await save(transcript, 'draft.json', article)
  await render({
    article: { ...article, author: 'imba久期BOT', body: `${article.body}\n\n<script>test</script> ![x](https://invalid.example)` },
    sources,
    warnings: [],
    reviews: [
      {
        hash: '',
        pass: false,
        issues: [],
        round: 1,
        changes: [],
        resolved: [],
        coreGap: null,
        note: '检查'
      }
    ],
    meetings: [
      {
        stage: 'article',
        title: '读稿',
        status: 'completed',
        lines: [
          { name: '银时', content: '一句吐槽' }
        ]
      }
    ]
  }, transcript)
  const page = await readFile(join(transcript, 'preview.html'), 'utf8')
  expect(page).toContain('审核未通过')
  expect(page).toContain('images/figure.png')
  expect(page).toContain(banner)
  expect(page).not.toContain('<script>')
  expect(page).not.toContain('src="https://invalid.example')
  expect(await readFile(join(transcript, 'article.md'), 'utf8')).not.toContain('一句吐槽')
  expect(await readFile(join(transcript, 'roundtable/index.md'), 'utf8')).toContain('一句吐槽')
})
