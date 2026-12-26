import type { Catalog } from '../collect/research.ts'
import type { Review } from './review.ts'
import { existsSync } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { savedArticleSchema } from './article.ts'
import { coverageSchema } from './blocks.ts'
import { savedCatalog, savedOutline, sourceList } from './checkpoint.ts'
import { phases } from './review.ts'
import { read } from './session.ts'

export async function restore(revise: string, out: string) {
  const reviews: Review[] = []
  let plan
  let files: Catalog | undefined
  const dir = resolve(revise)
  const draft = savedArticleSchema.parse(await read(dir, 'article.json'))
  const sources = sourceList.parse(await read(dir, 'sources.json'))
  for (const photo of sources.flatMap(s => s.photos ?? [])) {
    await mkdir(join(out, 'images'), { recursive: true })
    const file = `images/${photo.id}.png`
    await copyFile(join(dir, file), join(out, file))
  }
  if (existsSync(join(dir, 'review.json'))) {
    const prior: Review[] = (await read(dir, 'review.json')).reviews
    for (const item of prior) {
      if (!item.hash)
        break
      const file = `article-round-${reviews.length + 1}.json`
      if (existsSync(join(dir, file)))
        await copyFile(join(dir, file), join(out, file))
      const coverage = coverageSchema.safeParse(item.coverage)
      reviews.push({
        ...item,
        coverage: coverage.success ? coverage.data : undefined,
        round: reviews.length + 1
      })
    }
    if (reviews.length >= phases.length)
      throw new Error('该稿已完成三轮审核，不能通过修稿重置轮数')
  }
  if (existsSync(join(dir, 'outline.json')))
    plan = savedOutline.parse(await read(dir, 'outline.json'))
  if (existsSync(join(dir, 'catalog.json')))
    files = savedCatalog.parse(await read(dir, 'catalog.json'))
  return { draft, sources, files, plan, reviews }
}
