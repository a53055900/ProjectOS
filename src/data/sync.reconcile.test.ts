/**
 * 删除传播回归测试（P1-2 修复）
 *
 * 质检口径（报告第七章）：「服务端删除一条记录后所有设备刷新即消失」。
 * 这里直接驱动 createSyncDataSource，用 stub 的 fetch 模拟服务端：
 *   ① 本地与服务端对比，服务端已删除的记录在后台对账后被清掉
 *   ② 离线队列中待同步的记录受保护，不被误删（错删会丢数据）
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import Dexie from 'dexie'
import { createSyncDataSource } from './sync'
import { connectionState } from './connection'
import { syncDb } from './queue'

interface Rec {
  id: string
  createdAt: string
  updatedAt: string
  name: string
}

/** 服务端当前持有的记录集（stub fetch 的数据源） */
let serverItems: Rec[] = []

function stubFetch(): void {
  globalThis.fetch = vi.fn(async (input: unknown) => {
    const url = String(input)
    if (url.includes('/api/v1/test-items')) {
      return new Response(JSON.stringify({ items: serverItems, total: serverItems.length }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
}

class TestDb extends Dexie {
  items!: Dexie.Table<Rec, string>

  constructor() {
    super('sync-reconcile-test')
    this.version(1).stores({ items: 'id, createdAt' })
  }
}

/** 轮询等待条件成立（revalidate 是 fire-and-forget 后台任务） */
async function waitFor(cond: () => Promise<boolean>, ms = 3000): Promise<boolean> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await cond()) return true
    await new Promise((r) => setTimeout(r, 20))
  }
  return await cond()
}

const now = () => new Date().toISOString()
function rec(id: string, name: string): Rec {
  return { id, createdAt: now(), updatedAt: now(), name }
}

describe('删除传播（P1-2）：服务端删除传播到本地缓存', () => {
  let db: TestDb

  beforeEach(async () => {
    db = new TestDb()
    await db.open()
    await db.items.clear()
    await syncDb.queue.clear()
    serverItems = []
    connectionState.value = 'online'
    stubFetch()
  })

  it('服务端已删除的本地记录，在一次全量刷新后被清除', async () => {
    // 服务端只剩 KEEP；DELETED 已在服务端删除
    serverItems = [rec('KEEP', '保留')]
    // 本地缓存两台设备的旧视图：KEEP + DELETED
    await db.items.bulkPut([rec('KEEP', '保留'), rec('DELETED', '已删')])

    const ds = createSyncDataSource<Rec>(db.items, 'test-items', 'ti')
    await ds.list({}) // 触发后台 revalidate + reconcile

    const gone = await waitFor(async () => (await db.items.get('DELETED')) === undefined)
    expect(gone).toBe(true)
    expect(await db.items.get('KEEP')).toBeDefined()
  })

  it('离线队列中待同步的记录被保护，不因服务端暂时没有而被删', async () => {
    // 服务端只有 KEEP；OFFLINE-NEW 是本机离线时新建、还没推上去的
    serverItems = [rec('KEEP', '保留')]
    await db.items.bulkPut([
      rec('KEEP', '保留'),
      rec('OFFLINE-NEW', '离线新建'),
      rec('STALE', '无保护探针'),
    ])
    await syncDb.queue.add({
      resource: 'test-items',
      id: 'OFFLINE-NEW',
      op: 'create',
      payload: null,
      createdAt: now(),
      attempts: 0,
      lastError: null,
    })

    const ds = createSyncDataSource<Rec>(db.items, 'test-items', 'ti')
    await ds.list({})

    // 探针记录没有队列保护，应被对账删除——它被删即证明对账已执行
    const probeGone = await waitFor(async () => (await db.items.get('STALE')) === undefined)
    expect(probeGone).toBe(true)
    // 对账已执行的前提下，受保护记录必须仍然幸存
    expect(await db.items.get('OFFLINE-NEW')).toBeDefined()
    expect(await db.items.get('KEEP')).toBeDefined()
  })
})
