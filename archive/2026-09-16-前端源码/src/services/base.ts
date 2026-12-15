import { type Table } from 'dexie'
import type { BaseEntity } from '@/models'
import { uid } from '@/utils'

/**
 * 通用仓储工厂
 * 所有 service 通过它获得标准 CRUD，领域专属查询在各 service 内扩展。
 * 后续接入 REST / GraphQL 时，只需替换本文件的实现。
 */
export function createRepository<T extends BaseEntity>(table: Table<T, string>, prefix: string) {
  type New = Omit<T, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }

  function stamp(data: New, now = new Date().toISOString()) {
    const { id, ...rest } = data
    return {
      ...rest,
      id: id ?? uid(prefix),
      createdAt: now,
      updatedAt: now,
    } as unknown as T
  }

  return {
    table,
    async list(): Promise<T[]> {
      return table.toArray()
    },
    async get(id: string): Promise<T | undefined> {
      return table.get(id)
    },
    async create(data: New): Promise<T> {
      const rec = stamp(data)
      await table.put(rec)
      return rec
    },
    async bulkCreate(rows: New[]): Promise<T[]> {
      const now = new Date().toISOString()
      const recs = rows.map((r) => stamp(r, now))
      await table.bulkPut(recs)
      return recs
    },
    async update(id: string, patch: Partial<T>): Promise<void> {
      const cur = await table.get(id)
      if (!cur) return
      await table.put({ ...cur, ...patch, updatedAt: new Date().toISOString() } as T)
    },
    async remove(id: string): Promise<void> {
      await table.delete(id)
    },
    async bulkRemove(ids: string[]): Promise<void> {
      await table.bulkDelete(ids)
    },
    async clear(): Promise<void> {
      await table.clear()
    },
    count(): Promise<number> {
      return table.count()
    },
  }
}

export type Repository<T extends BaseEntity> = ReturnType<typeof createRepository<T>>
