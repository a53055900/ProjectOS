/**
 * LocalDataSource（架构设计 5.2）
 *
 * 现有 Dexie 逻辑的搬运，保留全部索引用法（含复合索引与多值索引）——离线降级必须
 * 保持 v1.0 的全部能力，这是 DATA-04 的底线。
 */
import type { Table } from 'dexie'
import type { BaseEntity } from '@/models'
import { uid } from '@/utils'
import type { DataSource, ListResult, Query } from './types'

export function createLocalDataSource<T extends BaseEntity>(
  table: Table<T, string>,
  prefix: string,
): DataSource<T> {
  type New = Omit<T, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }

  function stamp(data: New, now = new Date().toISOString()): T {
    const { id, ...rest } = data
    return { ...rest, id: id ?? uid(prefix), createdAt: now, updatedAt: now } as unknown as T
  }

  const num = (x: unknown): number => (typeof x === 'number' ? x : Number(x))
  const ge = (a: unknown, b: unknown): boolean =>
    typeof a === 'number' || typeof b === 'number' ? num(a) >= num(b) : String(a) >= String(b)
  const le = (a: unknown, b: unknown): boolean =>
    typeof a === 'number' || typeof b === 'number' ? num(a) <= num(b) : String(a) <= String(b)

  /** 把 Query.filter 转成 Dexie 的内存过滤；复合/多值索引仍走 where() 快速路径 */
  function match(row: T, filter: Record<string, unknown>): boolean {
    return Object.entries(filter).every(([k, v]) => {
      if (v === undefined) return true
      if (v !== null && typeof v === 'object' && ('gte' in v || 'lte' in v || 'in' in v || 'contains' in v)) {
        const cond = v as { gte?: unknown; lte?: unknown; in?: unknown[]; contains?: string }
        const cur = (row as unknown as Record<string, unknown>)[k]
        if (cond.gte !== undefined && !ge(cur, cond.gte)) return false
        if (cond.lte !== undefined && !le(cur, cond.lte)) return false
        if (cond.in !== undefined && !cond.in.includes(cur as never)) return false
        if (cond.contains !== undefined && !String(cur ?? '').includes(cond.contains)) return false
        return true
      }
      const cur = (row as unknown as Record<string, unknown>)[k]
      if (Array.isArray(v)) return Array.isArray(cur) && v.some((x) => cur.includes(x))
      return cur === v
    })
  }

  return {
    mode: 'local' as const,
    async list(query: Query = {}): Promise<ListResult<T>> {
      let rows = await table.toArray()
      if (query.filter && Object.keys(query.filter).length) {
        rows = rows.filter((r) => match(r, query.filter as Record<string, unknown>))
      }
      if (query.sort) {
        const desc = query.sort.startsWith('-')
        const field = desc ? query.sort.slice(1) : query.sort
        rows = [...rows].sort((a, b) => {
          const av = (a as unknown as Record<string, unknown>)[field]
          const bv = (b as unknown as Record<string, unknown>)[field]
          const cmp = av === bv ? 0 : av! > bv! ? 1 : -1
          return desc ? -cmp : cmp
        })
      }
      const total = rows.length
      if (query.cursor) {
        const idx = rows.findIndex((r) => r.id === query.cursor)
        if (idx >= 0) rows = rows.slice(idx + 1)
      }
      const page = query.limit ? rows.slice(0, query.limit) : rows
      return { items: page, total }
    },
    async get(id) {
      return table.get(id)
    },
    async create(data) {
      const rec = stamp(data)
      await table.put(rec)
      return rec
    },
    async bulkCreate(rows) {
      const now = new Date().toISOString()
      const recs = rows.map((r) => stamp(r, now))
      await table.bulkPut(recs)
      return recs
    },
    async update(id, patch) {
      const cur = await table.get(id)
      if (!cur) throw new Error(`记录不存在：${id}`)
      const next = { ...cur, ...patch, id, updatedAt: new Date().toISOString() } as T
      await table.put(next)
      return next
    },
    async remove(id) {
      await table.delete(id)
    },
    async bulkRemove(ids) {
      await table.bulkDelete(ids)
    },
    async clear() {
      await table.clear()
    },
    async count() {
      return table.count()
    },
  }
}
