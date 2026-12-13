/**
 * GET 短缓存（30s）行为测试
 *
 * 用一只独立的最小 Fastify 实例跑，而不是 buildApp：
 * buildApp 在测试模式下开了鉴权旁路，request.session 为空，缓存会被正确地跳过，
 * 那样就测不到真实路径。
 *
 * 断言的都是"会出事"的点：
 *  1. 30 秒内重复 GET 命中同一份 body（不再打库）
 *  2. 写请求成功后立刻失效，读到的必须是最新数据
 *  3. 不同工作区 / 不同账号 / 不同筛选参数不共用一个条目
 *  4. 鉴权类、文件类、管理类接口不进缓存
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { installListCache } from '../src/http/listCacheHook.js'
import { ListCache, cacheablePath, resourceOf } from '../src/http/listCache.js'

interface FakeCtx {
  workspaceId: string
  username: string
  role: 'admin' | 'worker'
}

function buildTinyApp(cache: ListCache) {
  const app = Fastify()
  let rows = [{ id: 'a', name: '一号' }]
  let ctx: FakeCtx = { workspaceId: 'ws-1', username: 'admin', role: 'admin' }
  // 模拟"鉴权钩子跑完"：把 session / workspace 挂到 request 上
  app.addHook('preHandler', async (request) => {
    ;(request as unknown as Record<string, unknown>).session = { username: ctx.username, role: ctx.role }
    ;(request as unknown as Record<string, unknown>).workspace = { id: ctx.workspaceId, db: {} }
  })
  installListCache(app, { cache })
  let dbHits = 0
  app.get('/api/v1/projects', async () => {
    dbHits += 1
    return { total: rows.length, items: rows }
  })
  app.post('/api/v1/projects', async (request) => {
    const body = request.body as { id: string; name: string }
    rows = [...rows, body]
    return { ok: true }
  })
  app.patch('/api/v1/settings/app', async () => ({ ok: true }))
  app.get('/api/v1/reports', async () => ({ rows: rows.length }))
  app.get('/api/v1/auth/session', async () => ({ user: ctx.username }))
  return {
    app,
    setCtx: (next: Partial<FakeCtx>) => { ctx = { ...ctx, ...next } },
    dbHits: () => dbHits,
  }
}

describe('ListCache 单元', () => {
  it('超时后取不到旧值', async () => {
    const cache = new ListCache({ ttlMs: 20 })
    cache.set('k', '{"a":1}')
    expect(cache.get('k')).toBe('{"a":1}')
    await new Promise((r) => setTimeout(r, 30))
    expect(cache.get('k')).toBeNull()
  })

  it('超过条数上限时淘汰最旧条目，不无界增长', () => {
    const cache = new ListCache({ maxEntries: 2 })
    cache.set('k1', '1')
    cache.set('k2', '2')
    cache.set('k3', '3')
    expect(cache.stats().size).toBe(2)
    expect(cache.get('k1')).toBeNull()
    expect(cache.get('k3')).toBe('3')
  })

  it('超大响应不缓存', () => {
    const cache = new ListCache({ maxBytes: 10 })
    cache.set('big', 'x'.repeat(20))
    expect(cache.get('big')).toBeNull()
  })

  it('鉴权/文件/管理接口不参与缓存', () => {
    expect(cacheablePath('/api/v1/projects')).toBe(true)
    expect(cacheablePath('/api/v1/projects?page=2')).toBe(true)
    expect(cacheablePath('/api/v1/auth/session')).toBe(false)
    expect(cacheablePath('/api/v1/blobs/abc')).toBe(false)
    expect(cacheablePath('/api/v1/admin/backups')).toBe(false)
    expect(cacheablePath('/health')).toBe(false)
  })
})

describe('GET 短缓存钩子', () => {
  let ctx: ReturnType<typeof buildTinyApp>
  beforeAll(async () => {
    ctx = buildTinyApp(new ListCache({ ttlMs: 30_000 }))
    await ctx.app.ready()
  })
  afterAll(async () => { await ctx.app.close() })

  it('第二次同样的 GET 命中缓存，不再查询', async () => {
    const first = await ctx.app.inject({ method: 'GET', url: '/api/v1/projects' })
    const second = await ctx.app.inject({ method: 'GET', url: '/api/v1/projects' })
    expect(first.statusCode).toBe(200)
    expect(first.headers['x-list-cache']).toBe('miss')
    expect(second.headers['x-list-cache']).toBe('hit')
    expect(second.body).toBe(first.body)
    const hitsAfterWarm = ctx.dbHits()
    await ctx.app.inject({ method: 'GET', url: '/api/v1/projects' })
    expect(ctx.dbHits()).toBe(hitsAfterWarm)
  })

  it('写请求成功后缓存立刻失效，读到的是新数据', async () => {
    await ctx.app.inject({ method: 'GET', url: '/api/v1/projects' })
    const write = await ctx.app.inject({
      method: 'POST', url: '/api/v1/projects', payload: { id: 'b', name: '二号' },
    })
    expect(write.statusCode).toBe(200)
    const after = await ctx.app.inject({ method: 'GET', url: '/api/v1/projects' })
    expect(after.headers['x-list-cache']).toBe('miss')
    expect(after.body).toContain('二号')
  })

  it('查询参数不同不共用条目', async () => {
    await ctx.app.inject({ method: 'GET', url: '/api/v1/projects?page=1' })
    const p2 = await ctx.app.inject({ method: 'GET', url: '/api/v1/projects?page=2' })
    expect(p2.headers['x-list-cache']).toBe('miss')
  })

  it('切换工作区不会读到别的工作区的缓存', async () => {
    await ctx.app.inject({ method: 'GET', url: '/api/v1/projects?ws=isolate' })
    ctx.setCtx({ workspaceId: 'ws-2' })
    const other = await ctx.app.inject({ method: 'GET', url: '/api/v1/projects?ws=isolate' })
    expect(other.headers['x-list-cache']).toBe('miss')
    ctx.setCtx({ workspaceId: 'ws-1' })
  })

  it('写无关资源（切页时那条 PATCH settings）不清空业务列表缓存', async () => {
    await ctx.app.inject({ method: 'GET', url: '/api/v1/projects' })
    await ctx.app.inject({ method: 'PATCH', url: '/api/v1/settings/app', payload: { lastRoute: 'devices' } })
    const again = await ctx.app.inject({ method: 'GET', url: '/api/v1/projects' })
    expect(again.headers['x-list-cache']).toBe('hit')
  })

  it('settings 写入不牵连报表/聚合缓存', async () => {
    await ctx.app.inject({ method: 'GET', url: '/api/v1/reports?date=2026-12-14' })
    await ctx.app.inject({ method: 'PATCH', url: '/api/v1/settings/app', payload: { theme: 'dark' } })
    const again = await ctx.app.inject({ method: 'GET', url: '/api/v1/reports?date=2026-12-14' })
    expect(again.headers['x-list-cache']).toBe('hit')
  })

  it('写同一资源会清掉该资源的缓存', async () => {
    await ctx.app.inject({ method: 'GET', url: '/api/v1/projects' })
    await ctx.app.inject({ method: 'POST', url: '/api/v1/projects', payload: { id: 'c', name: '三号' } })
    const again = await ctx.app.inject({ method: 'GET', url: '/api/v1/projects' })
    expect(again.headers['x-list-cache']).toBe('miss')
  })

  it('资源名解析：业务写=资源名，动作型入口=整体失效', () => {
    expect(resourceOf('/api/v1/tasks/abc')).toBe('tasks')
    expect(resourceOf('/api/v1/settings/app')).toBe('settings')
    expect(resourceOf('/api/v1/transaction')).toBeUndefined()
    expect(resourceOf('/api/v1/migration/import')).toBeUndefined()
  })

  it('鉴权接口不做缓存', async () => {
    const r1 = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/session' })
    expect(r1.headers['x-list-cache']).toBeUndefined()
  })
})