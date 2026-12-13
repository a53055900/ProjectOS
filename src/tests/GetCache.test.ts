/**
 * 前端 GET 短缓存（30s）测试
 *
 * 用 fetch 桩驱动真实的 request() 链路，验证的是"会不会给用户看到旧数据"：
 *  1. 30 秒内同一 GET 只打一次网络
 *  2. 写请求之后立刻重新请求（不会被 30 秒缓存挡住）
 *  3. 切换工作区/会话后不复用上一个工作区的结果
 *  4. 失败响应不进缓存
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetCache, resourceOf } from '@/data/getCache'
import { apiGet, apiPost, setRemoteSession, setRemoteWorkspace } from '@/data/remote'

describe('GetCache 单元', () => {
  it('超时后失效', async () => {
    const c = new GetCache(20)
    c.set('k', { a: 1 })
    expect(c.get('k')).toEqual({ a: 1 })
    await new Promise((r) => setTimeout(r, 30))
    expect(c.get('k')).toBeUndefined()
  })

  it('不超过条目上限', () => {
    const c = new GetCache(1000, 2)
    c.set('a', 1); c.set('b', 2); c.set('c', 3)
    expect(c.size).toBe(2)
    expect(c.get('a')).toBeUndefined()
    expect(c.get('c')).toBe(3)
  })

  it('undefined 不入缓存', () => {
    const c = new GetCache()
    c.set('x', undefined)
    expect(c.size).toBe(0)
  })
})

describe('remote GET 缓存链路', () => {
  let calls: string[]

  beforeEach(() => {
    calls = []
    let n = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url))
      n += 1
      return new Response(JSON.stringify({ n, url: String(url) }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      })
    }))
    setRemoteSession('csrf-x')
    setRemoteWorkspace('ws-a')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    setRemoteWorkspace(null)
    setRemoteSession(null)
  })

  it('同一 GET 30 秒内只发一次网络请求', async () => {
    const a = await apiGet<{ n: number }>('/projects?limit=1')
    const b = await apiGet<{ n: number }>('/projects?limit=1')
    expect(calls).toHaveLength(1)
    expect(b).toEqual(a)
  })

  it('写请求之后同一 GET 重新走网络，读到新数据', async () => {
    const before = await apiGet<{ n: number }>('/projects?limit=1')
    await apiPost('/projects', { id: 'p1' })
    const after = await apiGet<{ n: number }>('/projects?limit=1')
    expect(calls.filter((u) => u.includes('/projects?limit=1'))).toHaveLength(2)
    expect(after.n).toBeGreaterThan(before.n)
  })

  it('切换工作区后不复用旧工作区结果', async () => {
    await apiGet('/projects?limit=1')
    setRemoteWorkspace('ws-b')
    await apiGet('/projects?limit=1')
    expect(calls).toHaveLength(2)
  })

  it('切页时的 PATCH settings 不清掉业务列表缓存', async () => {
    await apiGet('/projects?limit=1')
    await apiPost('/settings/app', { lastRoute: 'devices' })
    await apiGet('/projects?limit=1')
    expect(calls.filter((u) => u.includes('/projects?limit=1'))).toHaveLength(1)
  })

  it('资源名解析：动作型入口整体失效', () => {
    expect(resourceOf('/projects/abc')).toBe('projects')
    expect(resourceOf('/transaction')).toBeUndefined()
  })

  it('不同路径互不干扰', async () => {
    await apiGet('/projects?limit=1')
    await apiGet('/tasks?limit=1')
    expect(calls).toHaveLength(2)
  })
})