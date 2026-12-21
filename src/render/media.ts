import type { Article, EvidenceSource } from '../editor/article.ts'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export function figures(article: Article) {
  return [
    ...(article.figure
      ? [article.figure]
      : []),
    ...article.moreFigures ?? []
  ]
}

export function figureName(index: number) {
  return index === 0
    ? 'figure'
    : `figure-${index + 1}`
}

export const marker = /\[\[(?:figure|photo:P\d+)\]\]/g

export function media(article: Article, sources: EvidenceSource[]) {
  const photos = sources.flatMap(s => s.photos ?? [])
  const diagrams = figures(article)
  let i = 0
  return Array.from(article.body.matchAll(marker), ([token]) => {
    if (token === '[[figure]]') {
      const name = figureName(i)
      return { file: `images/${name}.png`, title: diagrams[i++]?.title ?? '', digest: undefined }
    }
    const id = token.slice(8, -2)
    const photo = photos.find(p => p.id === id)
    if (!photo)
      throw new Error('原图编号不在已核实的素材中')
    return { file: `images/${photo.id}.png`, title: photo.title, digest: photo.digest }
  })
}

export async function imageBytes(dir: string, item: ReturnType<typeof media>[number]) {
  const data = await readFile(join(dir, item.file))
  if (item.digest && createHash('sha256').update(data).digest('hex') !== item.digest)
    throw new Error('原图内容已变化')
  return data
}

export function renderParts(body: string, render: (part: string) => string, image: (i: number) => string) {
  return body.split(marker).map((part, i) => (i
    ? image(i - 1)
    : '') + render(part)).join('')
}
