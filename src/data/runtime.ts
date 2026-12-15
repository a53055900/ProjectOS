import { type Table } from 'dexie'
import type { BaseEntity } from '@/models'
import { tableResource } from './table-map'
import type { DataSource } from './types'
import { dataMode } from './mode'

const cache = new Map<string, DataSource<never>>()

/**
 * DataSource 工厂 —— 架构设计 §5 的唯一装配点。
 * 三种模式（local / remote / readonly）的差异全部收敛在这里，
 * 业务层（services / views）无感知。
 *
 * 注意：直接使用调用方传入的 table 实例（而非按名字回查全局 db），
 * 这样测试里传入独立 Dexie 实例也能工作。
 */
export function getDataSource<T extends BaseEntity>(
  table: Table<T, string>,
  prefix: string,
): DataSource<T> {
  const mode = dataMode.value
  const key = `${table.name}:${mode}`
  const hit = cache.get(key)
  if (hit) return hit as unknown as DataSource<T>

  const resource = tableResource(table.name)
  let ds: DataSource<T>
  if (mode === 'readonly') {
    ds = lazy<T>(async () => {
      const { createRemoteDataSource } = await import('./remote')
      return createRemoteDataSource<T>(resource, prefix, 'readonly')
    })
  } else {
    ds = lazy<T>(async () => {
      const { createLocalDataSource } = await import('./local')
      const local = createLocalDataSource<T>(table, prefix)
      if (mode === 'local') return local
      const { createSyncDataSource } = await import('./sync')
      return createSyncDataSource<T>(table, resource, prefix)
    })
  }
  cache.set(key, ds as unknown as DataSource<never>)
  return ds
}

export function invalidateDataSourceCache() {
  cache.clear()
}

/** 延迟到首次调用时才 import 实现模块，避免顶层循环依赖与首屏负担 */
function lazy<T extends BaseEntity>(factory: () => Promise<DataSource<T>>): DataSource<T> {
  let real: Promise<DataSource<T>> | null = null
  const load = () => (real ??= factory())
  return new Proxy({} as DataSource<T>, {
    get(_, k) {
      if (k === 'mode') return dataMode.value
      return (...args: unknown[]) =>
        load().then((d) => {
          const fn = (d as unknown as Record<string, unknown>)[k as string]
          return typeof fn === 'function' ? fn(...args) : undefined
        })
    },
  }) as DataSource<T>
}
