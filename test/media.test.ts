import type { Article } from '../src/editor/article.ts'
import { Buffer } from 'node:buffer'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { photoLinks, preparePhoto, readmeLinks } from '../src/collect/photos.ts'
import { blogEntries } from '../src/collect/sources.ts'
import { blockingIssues, verify } from '../src/editor/article.ts'
import { relevant } from '../src/editor/context.ts'
import { measure } from '../src/editor/plan.ts'
import { describe, writeBody } from '../src/editor/write.ts'
import { media } from '../src/render/media.ts'

const blog = 'https://imba97.com/post/818'
const raw = '<img src="/uploads/a.png" alt="界面"><img src="https://imba97.com/uploads/a.png" alt="界面"><img src="/uploads/b.gif">'
const demo = {
  id: 'P1',
  title: '示例',
  digest: 'a'.repeat(64),
  url: 'https://imba97.com/uploads/a.png'
}
const source = {
  id: 'S1',
  title: '笔记',
  url: blog,
  body: '读取岗位，评估匹配，再生成招呼语',
  photos: [demo]
}
const flow = {
  kind: 'flow' as const,
  title: '匹配',
  sources: ['S1'],
  steps: [
    { label: '读取', detail: '岗位' },
    { label: '评估', detail: '匹配' }
  ]
}
const story: Article = {
  title: '浏览岗位',
  summary: '查看匹配结果',
  cover: ['岗位', '匹配'],
  body: '岗位\n\n[[photo:P1]]\n\n匹配\n\n[[figure]]\n\n结果\n\n[[figure]]',
  figure: flow,
  moreFigures: [
    { ...flow, title: '操作' }
  ],
  changes: [],
  evidence: []
}

it('解析博客中的绝对和相对图像、README 两种图像写法并去重', () => {
  const [item] = blogEntries(`<rss><channel><item><title>文章</title><link>${blog}</link><content:encoded><![CDATA[正文${raw}]]></content:encoded></item></channel></rss>`)
  expect(item?.blog?.images?.map(i => i.url)).toEqual([demo.url])
  const links = readmeLinks('![演示](./docs/shot.png)\n\n<img src="assets/ui.png">', 'author/tool')
  expect(links.map(i => i.url)).toEqual(['https://raw.githubusercontent.com/author/tool/HEAD/docs/shot.png', 'https://raw.githubusercontent.com/author/tool/HEAD/assets/ui.png'])
})

it('跳过非公开图片来源、图标和带凭据的地址', () => {
  const urls = [
    'http://imba97.com/unsafe.png',
    '//127.0.0.1/x.png',
    'https://imba97.com.evil.org/a.png',
    'https://user@imba97.com/a.png',
    'https://imba97.com/a.png?token=unknown',
    '/icon-128.png',
    '/logo.png',
    '/test.svg',
    '/demo.GIF'
  ]
  expect(photoLinks(urls.map(url => `<img src="${url}">`).join(''), blog)).toEqual([])
})

it('压缩原图为微信尺寸内的 PNG，小图不当作截图', async () => {
  const create = (width: number) => sharp({
    create: {
      width,
      height: 450,
      channels: 3,
      background: 'white'
    }
  }).jpeg().toBuffer()
  expect(await preparePhoto(await create(100))).toBeUndefined()
  const gif = await sharp(await create(440)).gif().toBuffer()
  expect(await preparePhoto(gif)).toBeUndefined()
  const result = await preparePhoto(await create(1650))
  expect(result?.length).toBeLessThan(1000000)
  expect(await sharp(result).metadata()).toMatchObject({ width: 1440, format: 'png' })
  await expect(preparePhoto(Buffer.from('<svg/>'))).rejects.toThrow()
})

it('混排图位必须独占段落，校验每一张图而非只校验首图', () => {
  expect(verify(story, [source])).toEqual([])
  expect(media(story, [source]).map(i => i.file)).toEqual(['images/P1.png', 'images/figure.png', 'images/figure-2.png'])
  expect(measure(story.body).words).toBe(6)
  for (const text of [
    '[[photo:P2]]',
    '正文[[photo:P1]]',
    '[[photo:P1]]\n\n[[photo:P1]]',
    '~~~\n[[photo:P1]]\n~~~'
  ]) {
    expect(blockingIssues({
      ...story,
      body: story.body.replace('[[photo:P1]]', text)
    }, [source]).length).toBeGreaterThan(0)
  }
  expect(blockingIssues({
    ...story,
    moreFigures: [
      {
        ...flow,
        sources: ['S8']
      }
    ]
  }, [source]).join()).toContain('S8')
  expect(verify({ ...story, body: `## 使用前先看边界\n\n${story.body}` }, [source]).join()).toContain('小标题')
})

it('按当前问题选择原文段落，保留来源、原图和原始数据', () => {
  const text = `${'其他段落。\n'.repeat(500)}IndexedDB 缓存按岗位查询`
  const input = [
    { ...source, body: text }
  ]
  const [excerpt] = relevant(input, 'IndexedDB 缓存', 100)
  expect(excerpt?.body).toContain('IndexedDB 缓存按岗位查询')
  expect(excerpt?.body.length).toBeLessThanOrEqual(100)
  expect(excerpt?.photos).toEqual([
    { id: demo.id, title: demo.title }
  ])
  expect(input[0]!.body).toBe(text)
})

it('正文含空编号时在独立审核前标记阻断，代码示例不受影响', () => {
  const check = (text: string) => blockingIssues({ ...story, body: `${story.body}\n\n${text}` }, [source])
  expect(check('1. 内容\n2. \n3. 内容').join()).toContain('列表有空项')
  expect(check('~~~md\n1. 内容\n2. \n~~~')).toEqual([])
})

it('片段预算不够时不拆开安装命令', () => {
  const commands = '~~~bash\npnpm install\npnpm build\n~~~'
  const body = '安装说明\n'.repeat(50) + commands
  for (const size of [21, 90]) {
    const excerpt = relevant([
      { ...source, body }
    ], 'pnpm install', size)[0]!.body
    expect(excerpt.includes('pnpm install')).toBe(excerpt.includes('pnpm build'))
    if (size >= 90)
      expect(excerpt).toContain(commands)
  }
})

it('图位和字符图混在一起时重新写正文，模型为两个技术图分别选择模板', async () => {
  const assignment = {
    sources: [source],
    angle: '解释岗位分析',
    outline: {
      genre: '软件介绍' as const,
      gap: '',
      sections: [],
      target: [1200, 2000]
    }
  }
  let calls = 0
  const body = await writeBody(async ({ prompt }) => {
    const retry = calls++ > 0
    if (retry)
      expect(JSON.parse(prompt).feedback).toContain('字符图')
    return {
      value: `${'一份完整的简历。'.repeat(170)}\n\n${retry ? story.body : '[[figure]]\n输入 → 输出'}`,
      provider: 'test',
      model: 'demo'
    }
  }, assignment)
  expect(calls).toBe(2)
  expect(body).toContain(story.body)
  const article = await describe(async ({ schema }) => {
    expect(schema?.properties.figures).toMatchObject({ minItems: 2, maxItems: 2 })
    return {
      value: '',
      structured: {
        title: '分析岗位',
        cover: story.cover,
        summary: story.summary,
        evidence: [
          {
            claim: '读取',
            quoteIds: ['S1-Q1']
          },
          {
            claim: '匹配',
            quoteIds: ['S1-Q2']
          }
        ],
        figures: [
          flow,
          { ...flow, kind: 'comparison', title: '匹配结果' }
        ]
      },
      provider: 'test',
      model: 'demo'
    }
  }, {
    ...assignment,
    sources: [
      { ...source, body: `${source.body}\n匹配结果来自岗位分析` }
    ]
  }, body)
  expect(article.figure?.kind).toBe('flow')
  expect(article.moreFigures?.[0]?.kind).toBe('comparison')
})
