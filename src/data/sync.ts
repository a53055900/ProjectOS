/**
 * SyncDataSource（架构设计 5.2 / 5.7）
 *
 * 不是一个新实现，而是「本地 + 远端」的组合策略：
 *   读：本地先返回（stale-while-revalidate），后台拉远端写回缓存
 *   写（在线）：直写服务端，成功后写本地缓存
 *   写（离线）：只写本地 + 入队，立即返回——离线条必须写明「保存成功」只是本地承诺
 *
 * 任何状态下方法都 resolve 而不 reject（DATA-10：不允许白屏）：
 * list 从本地返回，get 未命中返回 undefined。
 */
import type { Table } from 'dexie'
import type { BaseEntity } from '@/models'
import { connectionState } from './connection'
import { createLocalDataSource } from './local'
import { createRemoteDataSource } from './remote'
import { enqueue, allQueued } from './queue'
import type { DataSource, DataMode, ListResult, Query } from './types'

/** 后台 revalidate 完成后的回调，供 store 刷新用 */
type RevalidateHook = (resource: string) => void
const hooks: RevalidateHook[] = []
export function onRevalidated(fn: RevalidateHook): void {
  hooks.push(fn)
}
function notifyRevalidated(resource: string): void {
  for (const h of hooks) h(resource)
}

export function createSyncDataSource<T extends BaseEntity>(
  table: Table<T, string>,
  resource: string,
  prefix: string,
): DataSource<T> {
  const local = createLocalDataSource<T>(table, prefix)
  const remote = createRemoteDataSource<T>(resource, prefix, 'remote')

  /** 删除传播节流：同一资源两次全量对账的最小间隔 */
  const RECONCILE_INTERVAL_MS = 30_000
  let lastReconcileAt = 0

  /**
   * 删除传播（P1-2）：服务端删除的记录需传播到所有设备。
   * 全量拉取服务端 id 集，把「服务端已不存在、且不在离线队列里」的本地
   * 记录删掉。离线队列中的记录跳过——那是本机离线期间写的、还没同步
   * 上去，误删会丢数据（队列当前不自动重放，更必须保护）。
   */
  async function reconcileWithServer(): Promise<void> {
    const now = Date.now()
    if (now - lastReconcileAt < RECONCILE_INTERVAL_MS) return
    lastReconcileAt = now
    // 收集服务端全量 id（分页遍历）
    const serverIds = new Set<string>()
    let cursor: string | undefined
    do {
      const page: ListResult<T> = await remote.list({ limit: 1000, cursor })
      for (const item of page.items) serverIds.add(String(item.id))
      cursor = page.nextCursor
    } while (cursor)
    // 保护离线队列中本资源待写/待删的 id（delete 入队的除外——那条本来就是要删的）
    let queuedIds: Set<string> = new Set()
    try {
      const queued = await allQueued()
      queuedIds = new Set(
        queued.filter((q) => q.resource === resource && q.op !== 'delete').map((q) => q.id),
      )
    } catch {
      /* 队列读失败时保守处理：跳过本轮对账，宁可不删也不错删 */
      return
    }
    const stale: string[] = []
    const localKeys = await table.toCollection().primaryKeys()
    for (const key of localKeys) {
      const id = String(key)
      if (!serverIds.has(id) && !queuedIds.has(id)) stale.push(id)
    }
    if (stale.length > 0) await table.bulkDelete(stale)
  }

  /** 后台刷新远端并写缓存；失败静默——读路径不能因网络问题失败 */
  async function revalidate(query: Query): Promise<void> {
    if (connectionState.value === 'offline') return
    try {
      const { items } = await remote.list(query)
      await table.bulkPut(items)
      notifyRevalidated(resource)
      // 无过滤条件的全量刷新顺带做删除传播（有 filter 时服务端只返回子集，
      // 无法据此判断哪些记录该删）
      const hasFilter = query.filter && Object.keys(query.filter).length > 0
      if (!hasFilter) await reconcileWithServer()
    } catch {
      /* 保持本地数据可见，错误已在 connection 层计数 */
    }
  }

  /** 单条删除的完整策略（在线：先远端后本地；离线：本地 + 入队）
   *  具名函数而非对象方法：bulkRemove 复用它，避免 this 绑定在
   *  runtime.ts 的 Proxy 透传下丢失（曾导致 bulkRemove 崩溃）。 */
  async function removeOne(id: string): Promise<void> {
    if (connectionState.value === 'offline') {
      await enqueue({ resource, id, op: 'delete', payload: null })
      return local.remove(id)
    }
    try {
      await remote.remove(id)
    } catch {
      await enqueue({ resource, id, op: 'delete', payload: null })
    }
    await local.remove(id)
  }

  return {
    mode: 'remote' as DataMode,
    async list(query: Query = {}): Promise<ListResult<T>> {
      const localResult = await local.list(query)
      void revalidate({ filter: query.filter })
      return localResult
    },
    async get(id) {
      const hit = await local.get(id)
      void revalidate({ filter: { id } })
      return hit
    },
    async create(data) {
      const rec = (await local.create(data)) as T
      if (connectionState.value === 'offline') {
        await enqueue({ resource, id: String(rec.id), op: 'create', payload: rec as unknown as Record<string, unknown> })
        return rec
      }
      try {
        const saved = await remote.create(data as never)
        await table.put(saved)
        return saved
      } catch {
        // 服务端不可用时退化为本地保存 + 入队，不阻断 UI（DATA-10）
        await enqueue({ resource, id: String(rec.id), op: 'create', payload: rec as unknown as Record<string, unknown> })
        return rec
      }
    },
    async bulkCreate(rows) {
      const recs = await local.bulkCreate(rows)
      if (connectionState.value === 'offline') {
        for (const r of recs) {
          await enqueue({ resource, id: String(r.id), op: 'create', payload: r as unknown as Record<string, unknown> })
        }
        return recs
      }
      try {
        const saved = await remote.bulkCreate(rows as never)
        await table.bulkPut(saved)
        return saved
      } catch {
        for (const r of recs) {
          await enqueue({ resource, id: String(r.id), op: 'create', payload: r as unknown as Record<string, unknown> })
        }
        return recs
      }
    },
    async update(id, patch) {
      if (connectionState.value === 'offline') {
        const rec = await local.update(id, patch)
        await enqueue({ resource, id, op: 'update', payload: rec as unknown as Record<string, unknown> })
        return rec
      }
      try {
        const saved = await remote.update(id, patch)
        await table.put(saved)
        return saved
      } catch {
        const rec = await local.update(id, patch)
        await enqueue({ resource, id, op: 'update', payload: rec as unknown as Record<string, unknown> })
        return rec
      }
    },
    async remove(id) {
      await removeOne(id)
    },
    async bulkRemove(ids) {
      for (const id of ids) await removeOne(id)
    },
    async clear() {
      await local.clear()
      if (connectionState.value !== 'offline') {
        try {
          await remote.clear()
        } catch {
          /* 离线时由队列兜底 */
        }
      }
    },
    async count() {
      return local.count()
    },
  }
}

/** 只读远端：不落本地缓存，仅用于排查缓存问题（架构设计 5.3） */
export function createReadonlyDataSource<T extends BaseEntity>(resource: string, prefix: string): DataSource<T> {
  return createRemoteDataSource<T>(resource, prefix, 'readonly')
}
