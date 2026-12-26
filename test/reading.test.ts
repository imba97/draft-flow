import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { blockingIssues, savedArticleSchema } from '../src/editor/article.ts'
import { save } from '../src/editor/session.ts'
import { renderMarkdown, withoutLinks } from '../src/render/markdown.ts'
import { render } from '../src/render/preview.ts'
import { renderContent } from '../src/wechat/content.ts'
import { article, sources, temp } from './article-fixture.ts'

const name = 'flash-debug-js/flash-debug'
const url = `https://github.com/${name}`
const link = `[${name}](${url})`
const source = {
  id: 'S2',
  title: `${name} README`,
  url,
  body: '使用说明'
}
const body = `项目地址：${link}`
const label = `GitHub 开源：${name}`
const post = savedArticleSchema.parse({
  ...article,
  body: article.body.replace('[[figure]]', body),
  figure: null
})

it('单列仓库时使用 GitHub 开源标注，文末标题和网址分行显示，微信没有锚点', () => {
  const html = renderContent({
    article: post,
    sources: [...sources, source, source],
    extra: []
  })
  expect(html).toContain(label)
  expect(html).not.toContain('项目地址')
  expect(html).not.toMatch(/<a\b|href=|\]\(/)
  expect(html.split('延伸阅读')[0]).not.toContain(url)
  expect(html).toContain(`${name} README<br>${url}`)
  expect(html.split(url)).toHaveLength(2)
})

it.each([
  body,
  `项目地址：${name}`,
  `项目地址: ${url}.git`,
  String.raw`项目地址：[${name}]\(https\://github.com/${name}\)`,
  label
])('统一仓库行并保持重复排版结果一致 %s', (line) => {
  expect(withoutLinks(line)).toBe(label)
  expect(renderMarkdown(line)).toBe(`<p>${label}</p>\n`)
})

it('不主动添加仓库行，也不改写普通句子、其他站点或代码块', () => {
  const text = `用过 ${name}。\n\n原文中的项目地址：${name}\n\n项目地址：https://example.org/demo`
  expect(withoutLinks(text)).toBe(text)
  expect(renderMarkdown(text)).not.toContain('GitHub 开源')
  const code = `~~~md\n${body}\n~~~`
  expect(withoutLinks(code)).toBe(code)
  expect(renderMarkdown(code)).toContain(body)
})

it('支持引用式、转义括号、带括号的网址和链接中的强调', () => {
  expect(renderMarkdown(String.raw`[示例]\(https\://example.org/demo\)`)).toBe('<p>示例</p>\n')
  expect(renderMarkdown('[**说明**](https://example.org/a(b))')).toBe('<p><strong>说明</strong></p>\n')
  expect(renderMarkdown('[说明][src]\n\n[src]: https://example.org')).toBe('<p>说明</p>\n')
  expect(renderMarkdown('<https://example.org>')).not.toContain('href')
})

it('保留真实代码里的链接语法，文末没有公开来源时省略整栏', () => {
  const code = [
    `\`${link}\``,
    '',
    '~~~md',
    link,
    '~~~'
  ].join('\n')
  expect(withoutLinks(code)).toBe(code)
  expect(renderMarkdown(code).split(link)).toHaveLength(3)
  const html = renderContent({
    article: post,
    extra: [],
    sources: [
      { ...source, url: 'https://projects.imba97.dev/abc' }
    ]
  })
  expect(html).not.toContain('延伸阅读')
  expect(blockingIssues({ ...article, summary: link }, sources)).toContainEqual(expect.stringMatching(/^摘要只写纯文本/))
})

it('本地成稿与微信排版保持一致，内部审核导航独立保留', async () => {
  const out = await temp()
  await save(out, 'draft.json', post)
  await render({
    article: post,
    meetings: [],
    warnings: [],
    sources: [...sources, source],
    reviews: [
      {
        pass: true,
        round: 1,
        hash: 'mock',
        issues: [],
        resolved: [],
        changes: [],
        note: '核对通过',
        coreGap: null
      }
    ]
  }, out)
  const page = await readFile(join(out, 'preview.html'), 'utf8')
  const main = page.split('<article id="article">')[1]!.split('</article>')[0]!
  expect(main).toContain(label)
  expect(main).not.toMatch(/href=|\]\(/)
  expect(main).toContain(`${name} README<br>${url}`)
  expect(page).toContain('href="#review"')
  for (const file of ['article.md', 'wechat.html']) {
    const text = await readFile(join(out, file), 'utf8')
    expect(text).toContain(label)
    expect(text).not.toContain(link)
    expect(text).toContain(url)
  }
})
