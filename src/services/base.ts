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
    /**
     * 全量读取：按游标翻页把结果凑齐。
     * 旧实现只取首页（服务端默认 200 条），数据一多就会「少了几十条但页面不报错」，
     * 这种静默截断比慢更危险——用户会以为记录被删了。
     * 单次上限 500 条 × 20 页，超过就明确警告，而不是继续悄悄截断。
     */
    async list(): Promise<T[]> {
      if (source.mode === 'local') {
        const { items } = await source.list()
        return items
      }
      const out: T[] = []
      let cursor: string | undefined
      for (let i = 0; i < 20; i++) {
        const res = await source.list({ limit: 500, cursor })
        out.push(...res.items)
        if (!res.nextCursor) return out
        cursor = res.nextCursor
      }
      console.warn(`[repository] ${table.name} 超过 10000 条，列表已截断；请改用 page() 分页查询`)
      return out
    },
    /**
     * 服务端分页：只取当前页 + 总条数，不再把全表拉进内存。
     * 本地 IndexedDB 模式没有 offset 概念，退化为「全量后切片」，行为对调用方一致。
     */
    async page(opts: { page?: number; pageSize?: number; filter?: Record<string, unknown>; sort?: string; q?: string } = {}): Promise<{
      items: T[]
      total: number
      page: number
      pageSize: number
    }> {
      const pageSize = Math.min(1000, Math.max(1, opts.pageSize ?? 50))
      const page = Math.max(1, opts.page ?? 1)
      const offset = (page - 1) * pageSize
      if (source.mode !== 'local') {
        const res = await source.list({ limit: pageSize, offset, count: true, filter: opts.filter, sort: opts.sort, q: opts.q })
        return {
          items: res.items,
          total: typeof res.total === 'number' ? res.total : offset + res.items.length,
          page,
          pageSize,
        }
      }
      const all = await this.list()
      return { items: all.slice(offset, offset + pageSize), total: all.length, page, pageSize }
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
