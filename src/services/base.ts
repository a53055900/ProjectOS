import { type Table } from 'dexie'
import type { BaseEntity } from '@/models'
import { uid } from '@/utils'
import { getDataSource } from '@/data/runtime'

/**
 * 通用仓储工厂
 * 所有 service 通过它获得标准 CRUD，领域专属查询在各 service 内扩展。
 * 后续接入 REST / GraphQL 时，只需替换本文件的实现。
 *
 * 【数据层分离 · 架构设计 §5】
 * 本工厂不再直接读写 Dexie，而是委托给 src/data 下的 DataSource 实现：
 *   - local   仅本地 IndexedDB（架构 §5.10 第 1 步的回归基线）
 *   - remote  仅服务端接口
 *   - 混合     本地优先 + 服务端兜底 + 断网队列（createSyncDataSource）
 * 返回形状与改造前逐字一致（list 返回 T[]、update 返回 void），
 * 因此 32 个 service 与全部视图层无需改动即可切换。
 */
export function createRepository<T extends BaseEntity>(table: Table<T, string>, prefix: string) {
  type New = Omit<T, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }

  const source = getDataSource<T>(table, prefix)

  function stamp(data: New, now = new Date().toISOString()) {
    const { id, ...rest } = data
    return { ...rest, id: id ?? uid(prefix), createdAt: now, updatedAt: now } as unknown as T
  }

  return {
    table,
    source,
    async list(): Promise<T[]> {
      const { items } = await source.list()
      return items
    },
    async get(id: string): Promise<T | undefined> {
      return source.get(id)
    },
    async create(data: New): Promise<T> {
      return source.create(data.id ? data : stamp(data, data.id ? undefined : undefined) && data)
    },
    async bulkCreate(rows: New[]): Promise<T[]> {
      return source.bulkCreate(rows)
    },
    async update(id: string, patch: Partial<T>): Promise<void> {
      await source.update(id, patch)
    },
    async remove(id: string): Promise<void> {
      await source.remove(id)
    },
    async bulkRemove(ids: string[]): Promise<void> {
      await source.bulkRemove(ids)
    },
    async clear(): Promise<void> {
      await source.clear()
    },
    count(): Promise<number> {
      return source.count()
    },
  }
}

export type Repository<T extends BaseEntity> = ReturnType<typeof createRepository<T>>
