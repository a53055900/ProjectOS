/**
 * 把 GET 短缓存挂到 Fastify 上。
 *
 * 钩子顺序很关键：本模块必须在 installWorkspaceHook / installAuthHook 之后调用，
 * 这样 preHandler 跑到这里时 request.session 与 request.workspace 都已解析完成，
 * 既保证不会把未登录请求的响应缓存下来，也保证缓存 key 带上了工作区与账号。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { ListCache, cacheablePath, resourceOf } from './listCache.js'

interface CacheHookOptions {
  cache?: ListCache
  /** 命中/失效日志由调用方决定，默认静默（生产不打日志，避免刷屏） */
  onFlush?: (size: number, url: string) => void
}

export function installListCache(app: FastifyInstance, opts: CacheHookOptions = {}): ListCache {
  const cache = opts.cache ?? new ListCache()

  app.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.method !== 'GET') return
    if (!cacheablePath(request.url)) return
    if (!request.session) return
    const key = buildKey(request)
    const hit = cache.get(key)
    if (hit === null) return
    reply.header('X-List-Cache', 'hit')
    reply.header('Content-Type', 'application/json; charset=utf-8')
    reply.send(hit)
  })

  app.addHook('onSend', async (request: FastifyRequest, reply: FastifyReply, payload) => {
    if (request.method !== 'GET') return payload
    if (!cacheablePath(request.url)) return payload
    if (reply.getHeader('X-List-Cache') === 'hit') return payload
    if (reply.statusCode !== 200) return payload
    const type = String(reply.getHeader('content-type') ?? '')
    if (!type.includes('application/json')) return payload
    if (typeof payload !== 'string') return payload
    cache.set(buildKey(request), payload)
    reply.header('X-List-Cache', 'miss')
    return payload
  })

  // 任何写请求成功后整体失效：与其维护记录级反向索引，不如保证读到的一定是新数据
  app.addHook('onResponse', async (request, reply) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return
    if (reply.statusCode >= 400) return
    const size = cache.flush(/^\/api\/v1\/(stock-docs|stock-tx|payments|reports|orders|changes|tickets|settlements|acceptances|bom-items|work-qty)\b/.test(request.url) ? undefined : resourceOf(request.url))
    opts.onFlush?.(size, request.url)
  })

  return cache
}

function buildKey(request: FastifyRequest): string {
  const workspace = request.workspace?.id ?? '-'
  const user = request.session?.username ?? '-'
  const role = request.session?.role ?? '-'
  return `${workspace}|${user}|${role}|${request.url}`
}