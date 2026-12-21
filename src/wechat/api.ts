import type { Agent } from 'node:https'
import { Buffer } from 'node:buffer'
import { request } from 'node:https'
import { z } from 'zod'
import { config, host } from './tunnel.ts'

export class WechatRejection extends Error {}

type Endpoint = 'stable_token' | 'draft/batchget' | 'draft/get' | 'draft/add' | 'material/add_material' | 'media/uploadimg'

async function post(agent: Agent, endpoint: Endpoint, data: object, token?: string) {
  const params = new URLSearchParams()
  if (token)
    params.set('access_token', token)
  if (endpoint === 'material/add_material')
    params.set('type', 'image')
  const body = data instanceof FormData
    ? new Response(data)
    : Response.json(data)
  const bytes = Buffer.from(await body.arrayBuffer())
  const raw = await new Promise<string>((resolve, reject) => {
    const fail = () => reject(new Error(`微信 ${endpoint} 请求失败，请检查 SSH 和网络${endpoint === 'draft/add'
      ? '，重新投递前请先核对草稿箱'
      : ''}`))
    const req = request({
      agent,
      hostname: host,
      method: 'POST',
      path: `/cgi-bin/${endpoint}?${params}`,
      signal: AbortSignal.timeout(45000),
      headers: {
        'Content-Type': body.headers.get('content-type')!,
        'Content-Length': bytes.length
      }
    }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('error', fail)
      res.on('end', () => {
        if (res.statusCode === 200)
          resolve(Buffer.concat(chunks).toString('utf8'))
        else
          fail()
      })
    })
    req.on('error', fail)
    req.end(bytes)
  })
  let result
  try {
    result = JSON.parse(raw)
  }
  catch {
    throw new Error(`微信 ${endpoint} 返回了无效响应`)
  }
  if (typeof result?.errcode === 'number' && result.errcode !== 0)
    throw new WechatRejection(`微信 ${endpoint} 错误码 ${result.errcode}`)
  return result as unknown
}

const id = z.string().min(1)
const media = z.object({ media_id: id })
const pageSchema = z.object({
  total_count: z.number().int().nonnegative(),
  item: z.array(media.extend({
    content: z.object({
      news_item: z.array(z.object({
        title: z.string()
      }))
    })
  })).nullish()
})
const articleSchema = z.object({
  title: z.string(),
  author: z.string(),
  content: z.string(),
  thumb_media_id: id,
  content_source_url: z.string().optional()
})

export type News = z.infer<typeof articleSchema> & { digest: string }

function imageForm(bytes: Buffer, file: string) {
  const data = new FormData()
  data.set('media', new Blob([
    new Uint8Array(bytes)
  ], { type: 'image/png' }), file)
  return data
}

export async function wechat(agent: Agent) {
  const get = config('wechat')
  const auth = await post(agent, 'stable_token', {
    grant_type: 'client_credential',
    appid: get('WX_APP_ID'),
    secret: get('WX_APP_SECRET'),
    force_refresh: false
  })
  const token = z.object({ access_token: id }).parse(auth).access_token
  return draftClient((endpoint, body) => post(agent, endpoint, body, token))
}

export function draftClient(call: (endpoint: Endpoint, body: object) => Promise<unknown>) {
  return {
    async preflight() {
      pageSchema.parse(await call('draft/batchget', { offset: 0, count: 1, no_content: 1 }))
    },
    async find(title: string) {
      let offset = 0
      while (true) {
        const page = pageSchema.parse(await call('draft/batchget', { offset, count: 20, no_content: 1 }))
        const items = page.item ?? []
        const match = items.find(item => item.content.news_item.some(a => a.title === title))
        if (match)
          return match.media_id
        offset += items.length
        if (offset >= page.total_count)
          return
        if (!items.length)
          throw new Error('未能完整读取微信草稿列表')
      }
    },
    async cover(bytes: Buffer) {
      const result = await call('material/add_material', imageForm(bytes, 'cover.png'))
      return media.parse(result).media_id
    },
    async figure(bytes: Buffer) {
      const result = await call('media/uploadimg', imageForm(bytes, 'figure.png'))
      return z.object({
        url: z.url().regex(/^https?:\/\/[a-z0-9.-]+\.qpic\.cn\//i)
      }).parse(result).url
    },
    async add(article: News) {
      return media.parse(await call('draft/add', {
        articles: [article]
      })).media_id
    },
    async read(mediaId: string) {
      const result = await call('draft/get', { media_id: mediaId })
      return z.object({
        news_item: z.array(articleSchema)
      }).parse(result).news_item
    }
  }
}

export type Client = Awaited<ReturnType<typeof wechat>>
