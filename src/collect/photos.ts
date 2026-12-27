import type { DefaultTreeAdapterMap } from 'parse5'
import type { EvidenceSource } from '../editor/article.ts'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import MarkdownIt from 'markdown-it'
import { parseFragment } from 'parse5'
import sharp from 'sharp'
import { z } from 'zod'

export const photoSchema = z.object({
  id: z.string().regex(/^P[1-4]$/),
  title: z.string().max(70),
  url: z.url().startsWith('https://'),
  digest: z.string().regex(/^[a-f0-9]{64}$/)
})

const md = new MarkdownIt({ html: true })
const allowed = new Set([
  'imba97.com',
  'www.imba97.com',
  'raw.githubusercontent.com',
  'user-images.githubusercontent.com'
])

// 只读取原文里明确引用的图片。相对路径分别以文章和仓库默认分支为基准。
export function photoLinks(html: string, base: string) {
  const links = new Map<string, string>()
  function visit(node: DefaultTreeAdapterMap['node']) {
    if ('tagName' in node && node.tagName === 'img') {
      const attrs = Object.fromEntries(node.attrs.map(a => [a.name, a.value]))
      const src = attrs.src || attrs['data-src']
      if (!src || !URL.canParse(src, base))
        return
      const url = new URL(src, base)
      if (url.protocol !== 'https:' || !allowed.has(url.hostname) || url.port || url.username || url.password || url.search)
        return
      if (!/\.(?:png|jpe?g|webp)$/i.test(url.pathname) || /(?:^|[/._-])(?:logo|avatar|icon|badge|favicon|cover)(?:[/._-]|$)/i.test(url.pathname))
        return
      url.hash = ''
      links.set(url.href, (attrs.alt ?? '').trim().slice(0, 60))
    }
    if ('childNodes' in node)
      node.childNodes.forEach(visit)
  }
  visit(parseFragment(html))
  return Array.from(links, ([url, title]) => ({ url, title })).slice(0, 5)
}

export function readmeLinks(markdown: string, slug: string) {
  return photoLinks(md.render(markdown), `https://raw.githubusercontent.com/${slug}/HEAD/`)
}

async function getBytes(url: string) {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000)
  })
  const maxBytes = 8 * 1024 * 1024
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes)
    throw new Error('图片过大或读取失败')
  const chunks: Buffer[] = []
  let size = 0
  const reader = response.body.getReader()
  while (true) {
    const data = await reader.read()
    if (data.done)
      break
    size += data.value.length
    if (size > maxBytes) {
      await reader.cancel()
      throw new Error('图片过大')
    }
    chunks.push(Buffer.from(data.value))
  }
  return Buffer.concat(chunks)
}

export async function preparePhoto(bytes: Buffer) {
  const src = sharp(bytes, { limitInputPixels: 16000000, page: 0, pages: 1 })
  const { format, width, height, pages } = await src.metadata()
  if (!['png', 'jpeg', 'webp'].includes(format) || (pages ?? 1) > 1 || Math.min(width, height) < 240)
    return
  for (const max of [1440, 1080, 800]) {
    const data = await src.clone().rotate().resize({ width: max, withoutEnlargement: true }).png({ palette: true, compressionLevel: 9 }).toBuffer()
    if (data.length < 1000000)
      return data
  }
}

export async function collectPhotos(sources: EvidenceSource[], dir: string, warnings: string[]) {
  const seen = new Set<string>()
  const candidates = sources.flatMap(source => (source.images ?? []).map(image => ({ image, source })))
    .filter(({ image }) => !seen.has(image.url) && seen.add(image.url))
    .slice(0, 5)
  if (!candidates.length)
    return sources
  await mkdir(join(dir, 'images'), { recursive: true })
  const prepared = await Promise.all(candidates.map(async ({ image, source }) => {
    try {
      const bytes = await getBytes(image.url).catch(() => getBytes(image.url))
      const data = await preparePhoto(bytes)
      if (data) {
        return {
          image,
          source,
          data,
          digest: createHash('sha256').update(data).digest('hex')
        }
      }
    }
    catch {
      warnings.push(`${source.id} 中一张图片无法读取，已跳过`)
    }
  }))
  const used = new Set<string>()
  for (const result of prepared) {
    if (!result || used.has(result.digest) || used.size >= 4)
      continue
    const { source, image, data, digest } = result
    used.add(digest)
    const id = `P${used.size}`
    await writeFile(join(dir, 'images', `${id}.png`), data)
    source.photos ??= []
    source.photos.push({
      id,
      title: image.title || `${source.title.slice(0, 46)} · 原文配图 ${used.size}`,
      url: image.url,
      digest
    })
  }
  return sources
}
