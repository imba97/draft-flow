import type { Client, News } from '../src/wechat/api.ts'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reconcile, signature } from '../src/automation/delivery.ts'
import { reviewedHash, savedArticleSchema } from '../src/editor/article.ts'
import { save, sourceList } from '../src/editor/compose.ts'
import { codeStructure } from '../src/render/code.ts'
import { listStructure } from '../src/render/lists.ts'
import { draftClient, WechatRejection } from '../src/wechat/api.ts'
import { renderContent } from '../src/wechat/content.ts'
import { createDraft, prepareDraft, submitDraft, uploadDraft } from '../src/wechat/draft.ts'
import { newsSignature } from '../src/wechat/signature.ts'

const article = savedArticleSchema.parse({
  title: '测试面板',
  summary: '记录一次本地试用',
  cover: ['上报', '查看'],
  body: `${'这是一条示例日志。'.repeat(12)}\n\n[[figure]]\n\n` + '`<device-id>`',
  figure: {
    kind: 'flow',
    title: '本地试用',
    steps: [
      { label: '启动', detail: '打开面板' },
      { label: '查看', detail: '搜索日志' }
    ],
    sources: ['S1']
  },
  evidence: [
    { claim: '查看面板', source: 'S1', quote: '在本地打开面板' },
    { claim: '搜索日志', source: 'S1', quote: '输入关键词搜索日志' }
  ]
})
const sources = sourceList.parse([
  {
    id: 'S1',
    title: '笔记',
    body: '在本地打开面板，输入关键词搜索日志。',
    url: 'https://imba97.com/post/821'
  }
])
const hash = reviewedHash(article, sources, [])
const image = 'https://mmbiz.qpic.cn/mmbiz_png/demo/0'
let dir: string
let api: Client
let sent: News
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wx-draft-'))
  await mkdir(join(dir, 'images'))
  for (const name of ['cover', 'figure'])
    await writeFile(join(dir, `images/${name}.png`), Buffer.from(name))
  await save(dir, 'article.json', article)
  await save(dir, 'sources.json', sources)
  await save(dir, 'review.json', {
    reviews: [
      { pass: true, hash, issues: [] }
    ]
  })
  api = {
    preflight: vi.fn(async () => {}),
    find: vi.fn(async () => undefined),
    cover: vi.fn(async () => 'thumb-id'),
    figure: vi.fn(async () => image),
    add: vi.fn(async (news) => {
      sent = news
      return 'draft-id'
    }),
    read: vi.fn(async () => [sent])
  }
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

it('只上传一篇图文，封面、正文图、署名、原文地址分开传，回读成功后不记录媒体编号', async () => {
  await createDraft(api, await prepareDraft(dir), dir)
  expect(api.add).toHaveBeenCalledOnce()
  expect(api.read).toHaveBeenCalledWith('draft-id')
  expect(sent).toMatchObject({
    author: 'imba久期BOT',
    content_source_url: sources[0]!.url,
    thumb_media_id: 'thumb-id',
    digest: article.summary
  })
  expect(sent.content).toContain(image)
  expect(sent.content).toContain('&lt;device-id&gt;')
  expect(sent.content).not.toMatch(/images\/|\[\[figure\]\]|审核|imba久期BOT/)
  const receipt = JSON.parse(await readFile(join(dir, 'wechat.json'), 'utf8'))
  expect(receipt).toEqual({ title: article.title, status: 'verified' })
})

it('微信回读图片允许尺寸和属性变更', async () => {
  api.read = async () => [
    {
      ...sent,
      content: sent.content.replace('src="', 'data-src="').replace('/demo/0', '/demo/640?from=wx')
    }
  ]
  await createDraft(api, await prepareDraft(dir), dir)
  expect(await readFile(join(dir, 'wechat.json'), 'utf8')).toContain('verified')
})

it('回读图片路径指向其他素材时拦截', async () => {
  api.read = async () => [
    {
      ...sent,
      content: sent.content.replace('/demo/0', '/other/640')
    }
  ]
  await expect(createDraft(api, await prepareDraft(dir), dir)).rejects.toThrow('回读')
})

it('未审核或审核后修改过的稿件不能上传', async () => {
  await save(dir, 'article.json', { ...article, title: '另一篇' })
  await expect(prepareDraft(dir)).rejects.toThrow('不匹配')
  await save(dir, 'review.json', {
    reviews: [
      {
        pass: false,
        issues: ['待改']
      }
    ]
  })
  await expect(prepareDraft(dir)).rejects.toThrow('未通过审核')
})

it('同名草稿存在时连图片也不传', async () => {
  api.find = async () => 'existing'
  await expect(createDraft(api, await prepareDraft(dir), dir)).rejects.toThrow('同名')
  expect(api.cover).not.toHaveBeenCalled()
  expect(api.figure).not.toHaveBeenCalled()
  expect(api.add).not.toHaveBeenCalled()
})

it('写入超时后即使列表里暂时看不到，也不能再次新建', async () => {
  const draft = await prepareDraft(dir)
  vi.mocked(api.add).mockRejectedValueOnce(new Error('超时'))
  await expect(createDraft(api, draft, dir)).rejects.toThrow('超时')
  await expect(createDraft(api, draft, dir)).rejects.toThrow('可能已投递')
  expect(api.add).toHaveBeenCalledOnce()
  expect(api.cover).toHaveBeenCalledOnce()
})

it('回读时发现正文不一致，保留已创建标记', async () => {
  api.read = async () => [
    { ...sent, content: '内容变化' }
  ]
  await expect(createDraft(api, await prepareDraft(dir), dir)).rejects.toThrow('回读')
  expect(await readFile(join(dir, 'wechat.json'), 'utf8')).toContain('created')
})

it('投递兼容有建议的通过稿，未满三轮不能放过修订项，阻断项始终拒绝', async () => {
  async function check(round: number, severity: string) {
    const issues = [
      {
        number: 'R1-1',
        id: '图示范围',
        target: '图题',
        reason: '说明范围',
        fix: '限定本机',
        severity
      }
    ]
    await save(dir, 'review.json', {
      reviews: Array.from({ length: round }, (_, i) => ({
        round: i + 1,
        pass: i === round - 1,
        hash,
        coreGap: null,
        issues
      }))
    })
    return prepareDraft(dir)
  }
  await expect(check(1, '建议')).resolves.toBeDefined()
  await expect(check(2, '修订')).rejects.toThrow('未通过审核')
  await expect(check(3, '修订')).resolves.toBeDefined()
  await expect(check(3, '阻断')).rejects.toThrow('未通过审核')
  await expect(check(3, '未知等级')).rejects.toThrow('未通过审核')
})

const steps = [
  '执行匹配，查看分数、命中点和缺失技能',
  '生成招呼语',
  '复制招呼语',
  '自己粘贴并发送'
]
const ordered = steps.map((s, i) => `${i + 1}. ${s}`).join('\n')

it('复现四步多出五个空编号，微信列表下仅有四个直接子节点', () => {
  const html = renderContent({
    article: { ...article, body: ordered, figure: null },
    sources,
    extra: []
  })
  expect(html).toContain(`<ol>${steps.map(s => `<li>${s}</li>`).join('')}</ol>`)
  expect(listStructure(html)).toEqual([
    JSON.stringify(['ol', '1', ...steps])
  ])
  expect(() => listStructure(`<ol>\n${steps.map(s => `<li>${s}</li>`).join('\n')}\n</ol>`)).toThrow('空项')
})

it('嵌套列表保留起始序号，代码块中的换行不受影响', () => {
  const body = '3. **第一步**\n   - 选项 A\n   - 选项 B\n\n4. 第二步\n\n~~~sh\nfirst\n  second\n~~~'
  const html = renderContent({
    article: { ...article, body, figure: null },
    sources,
    extra: []
  })
  expect(listStructure(html).map(v => JSON.parse(v).slice(0, 2))).toEqual([
    ['ol', '3'],
    ['ul', '1']
  ])
  expect(html).toContain('first<br>&nbsp;&nbsp;second')
  expect(() => listStructure('<ol><li><br></li></ol>')).toThrow('空项')
})

it('微信代码块显式分行，保留空行、缩进和转义，行内代码不受影响', () => {
  const body = [
    '`inline`',
    '',
    '~~~ts',
    'const md = new MarkdownIt()',
    '',
    'md.use(plugin, {',
    '\tname: "<br> & <script>"',
    '})',
    '~~~',
    '',
    '    one',
    '      two  columns'
  ].join('\r\n')
  const html = renderContent({
    article: { ...article, body, figure: null },
    sources,
    extra: []
  })
  expect(html).toContain('class="language-ts">const md = new MarkdownIt()<br><br>md.use(plugin, {<br>')
  expect(html).toContain('&lt;br&gt; &amp; &lt;script&gt;')
  expect(html).toContain('>inline</code>')
  expect(codeStructure(html).map(block => block.replaceAll('\u00A0', ' '))).toEqual([
    'const md = new MarkdownIt()\n\nmd.use(plugin, {\n    name: "<br> & <script>"\n})',
    'one\n  two  columns'
  ])
})

it.each(['换行', '缩进'])('代码%s丢失时，微信回读和自动补记都无法核实入稿', async (lost) => {
  const draft = await prepareDraft(dir)
  draft.copy.article.body += '\n\n~~~js\ncall({\n  key: true\n})\n~~~'
  const damage = (html: string) => lost === '换行'
    ? html.replace('<br>', '\n')
    : html.replace('&nbsp;', '')
  api.read = async () => [
    {
      ...sent,
      content: damage(sent.content)
    }
  ]
  await expect(createDraft(api, draft, dir)).rejects.toThrow('回读')
  const digest = (html: string) => signature(sent.title, sent.author, sent.content_source_url!, html)
  expect(digest(damage(sent.content))).not.toEqual(digest(sent.content))
  expect(await readFile(join(dir, 'wechat.json'), 'utf8')).toContain('created')
})

it('允许微信规范化换行标签和不换行空格的编码', async () => {
  const draft = await prepareDraft(dir)
  draft.copy.article.body += '\n\n~~~js\ncall({\n  key: true\n})\n~~~'
  api.read = async () => [
    {
      ...sent,
      content: sent.content.replaceAll('<br>', '<br />').replaceAll('&nbsp;', '\u00A0')
    }
  ]
  await createDraft(api, draft, dir)
  expect(await readFile(join(dir, 'wechat.json'), 'utf8')).toContain('verified')
})

it('草稿回读插入空 li 即使纯文本相同也不能通过', async () => {
  const draft = await prepareDraft(dir)
  draft.copy.article.body += `\n\n${ordered}`
  api.read = async () => [
    {
      ...sent,
      content: sent.content.replace('<ol>', '<ol><li></li>')
    }
  ]
  await expect(createDraft(api, draft, dir)).rejects.toThrow('回读')
})

it('原图与两张技术图按正文顺序读取上传、逐一核对，原图更换后拒绝投递', async () => {
  const bytes = Buffer.from('source')
  const digest = createHash('sha256').update(bytes).digest('hex')
  const refs = sourceList.parse([
    {
      ...sources[0],
      photos: [
        {
          id: 'P1',
          title: '示例',
          url: 'https://imba97.com/a.png',
          digest
        }
      ]
    }
  ])
  const story = savedArticleSchema.parse({
    ...article,
    body: `${article.body}\n\n[[photo:P1]]\n\n另一张\n\n[[figure]]`,
    moreFigures: [
      { ...article.figure, title: '对比结果', kind: 'comparison' }
    ]
  })
  await save(dir, 'article.json', story)
  await save(dir, 'sources.json', refs)
  await save(dir, 'review.json', {
    reviews: [
      {
        hash: reviewedHash(story, refs, []),
        pass: true,
        issues: []
      }
    ]
  })
  await writeFile(join(dir, 'images/P1.png'), bytes)
  await writeFile(join(dir, 'images/figure-2.png'), 'second')
  const draft = await prepareDraft(dir)
  const read = vi.fn(async (b: Buffer) => `https://mmbiz.qpic.cn/${b}/0`)
  api.figure = read
  api.read = async () => [
    {
      ...sent,
      content: sent.content.replace('/second/0', '/figure/640')
    }
  ]
  await expect(createDraft(api, draft, dir)).rejects.toThrow('回读')
  expect(read.mock.calls.map(([data]) => String(data))).toEqual(['figure', 'source', 'second'])
  expect(sent.content).toMatch(/figure\/0.*source\/0.*second\/0/s)
  await writeFile(join(dir, 'images/P1.png'), 'modified')
  await expect(prepareDraft(dir)).rejects.toThrow('原图内容已变化')
})

it('失败后仅续传剩余素材，明确拒绝后可复用已经上传的封面', async () => {
  const draft = await prepareDraft(dir)
  const urls: string[] = []
  vi.mocked(api.cover).mockRejectedValueOnce(new Error('断开'))
  await expect(uploadDraft(api, draft, dir, urls)).rejects.toThrow()
  const news = await uploadDraft(api, draft, dir, urls)
  expect(api.figure).toHaveBeenCalledOnce()
  vi.mocked(api.add).mockRejectedValueOnce(new WechatRejection('拒绝'))
  await expect(submitDraft(api, news, dir)).rejects.toThrow()
  await submitDraft(api, news, dir)
  expect(api.cover).toHaveBeenCalledTimes(2)
})
it('补记也核对封面和正文图地址，允许正常的尺寸改写', async () => {
  await createDraft(api, await prepareDraft(dir), dir)
  const pending = {
    article: {
      id: 'DF-001',
      topicId: 'TP-001',
      title: sent.title,
      project: 'demo',
      angle: 'demo',
      draftedAt: '2026-10-01',
      links: []
    },
    signature: newsSignature(sent),
    mediaVerified: true as const,
    run: '21'
  }
  api.find = async () => 'a'
  api.read = async () => [
    {
      ...sent,
      content: sent.content.replace('/demo/0', '/demo/640')
    }
  ]
  expect(await reconcile(api, pending)).toBe(true)
  api.read = async () => [
    { ...sent, thumb_media_id: 'other' }
  ]
  expect(await reconcile(api, pending)).toBe(false)
  api.read = async () => [
    {
      ...sent,
      content: sent.content.replace('/demo/0', '/other/0')
    }
  ]
  expect(await reconcile(api, pending)).toBe(false)
})

it('预检只读一次精简列表，投递查重仍然翻到后续页', async () => {
  const call = vi.fn().mockResolvedValueOnce({ total_count: 101 }).mockResolvedValueOnce({
    total_count: 2,
    item: [
      {
        media_id: '1',
        content: {
          news_item: [
            { title: '其他' }
          ]
        }
      }
    ]
  }).mockResolvedValueOnce({
    total_count: 2,
    item: [
      {
        media_id: '2',
        content: {
          news_item: [
            { title: '目标' }
          ]
        }
      }
    ]
  })
  const client = draftClient(call)
  await client.preflight()
  expect(call).toHaveBeenCalledTimes(1)
  expect(call).toHaveBeenCalledWith('draft/batchget', { offset: 0, count: 1, no_content: 1 })
  expect(await client.find('目标')).toBe('2')
  expect(call).toHaveBeenLastCalledWith('draft/batchget', { offset: 1, count: 20, no_content: 1 })
})
