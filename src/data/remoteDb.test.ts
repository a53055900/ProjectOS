import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemoteTable } from './remoteDb'
import { setRemoteSession, setRemoteWorkspace } from './remote'

describe('remote database adapter', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('loads every server page instead of truncating at the first page', async () => {
    setRemoteSession('csrf')
    setRemoteWorkspace('legacy')
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), 'http://projectos.test')
      const items = url.searchParams.has('cursor') ? [{ id: 'b', createdAt: '2', updatedAt: '2', name: 'second' }] : [{ id: 'a', createdAt: '1', updatedAt: '1', name: 'first' }]
      return new Response(JSON.stringify({ items, nextCursor: url.searchParams.has('cursor') ? undefined : 'next' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const rows = await new RemoteTable<any>('projects', 'prj').toArray()

    expect(rows.map((row) => row.id)).toEqual(['a', 'b'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('limit=1000')
  })
})

describe('remote adapter 表清单完整性', () => {
  it('本地表清单里的每张表都登记在远程适配器里', async () => {
    // 这张「漏登记」曾经让库存中心整页白屏：TABLE_NAMES 加了 materialBarcodes，
    // 但远程适配器的 names 里没加，createRepository 拿到 undefined 表句柄直接抛 TypeError。
    const { TABLE_NAMES } = await import('@/database/db')
    const { REMOTE_TABLE_NAMES, createRemoteDatabase } = await import('./remoteDb')
    const missingLocal = TABLE_NAMES.filter((n) => !(REMOTE_TABLE_NAMES as readonly string[]).includes(n))
    expect(missingLocal).toEqual([])
    const db = createRemoteDatabase() as Record<string, unknown>
    expect(TABLE_NAMES.filter((n) => !db[n])).toEqual([])
  })
})

describe('remote 事务垫片', () => {
  it('按 Dexie 签名 (mode, ...tables, fn) 执行回调，而不是把表句柄当回调', async () => {
    // 线上事故：垫片写成 (mode, tables, fn)，模板建项目时 fn 是第三张表，
    // 调用即抛 “n is not a function”，前端只看到「保存失败」。
    const { createRemoteDatabase } = await import('./remoteDb')
    const db = createRemoteDatabase()
    const calls: string[] = []
    const result = await db.transaction('rw', db.projects, db.tasks, db.bomItems, async () => {
      calls.push('scope')
      return 'done'
    })
    expect(result).toBe('done')
    expect(calls).toEqual(['scope'])
  })

  it('没有回调时给出可读报错', async () => {
    const { createRemoteDatabase } = await import('./remoteDb')
    const db = createRemoteDatabase()
    await expect(db.transaction('rw', db.projects)).rejects.toThrow(/回调函数/)
  })
})
