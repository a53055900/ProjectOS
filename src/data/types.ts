/**
 * 数据源契约（架构设计 5.1）
 *
 * 签名刻意与现有 createRepository 返回值完全一致，因此 32 个 service 的方法体
 * 几乎不用改——这是「应用层 / 数据层分离」能低风险落地的关键。
 */
import type { BaseEntity } from '@/models'

export type Query = {
  filter?: Record<string, unknown>
  sort?: string
  cursor?: string
  limit?: number
  /** 按页跳转时的偏移量（与 cursor 互斥，服务端支持） */
  offset?: number
  /** 请求服务端同时返回总条数（服务端 count=1） */
  count?: boolean
  /** 通用关键字：服务端对文本列做 OR LIKE */
  q?: string
  /** 请求包含软删除记录（默认只返回未删除） */
  includeDeleted?: boolean
}

/** 列表统一返回分页信封；LocalDataSource 会把结果塞进 items */
export type ListResult<T> = { items: T[]; nextCursor?: string; total?: number }

export interface DataSource<T extends BaseEntity> {
  readonly mode: DataMode
  list(query?: Query): Promise<ListResult<T>>
  get(id: string): Promise<T | undefined>
  create(entity: Omit<T, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<T>
  bulkCreate(entities: (Omit<T, 'id' | 'createdAt' | 'updatedAt'> & { id?: string })[]): Promise<T[]>
  update(id: string, patch: Partial<T>): Promise<T>
  remove(id: string): Promise<void>
  bulkRemove(ids: string[]): Promise<void>
  clear(): Promise<void>
  count(): Promise<number>
}

/** 运行模式（架构设计 5.3，PEND-08）：写入 settings，换设备后随服务端同步 */
export type DataMode = 'local' | 'remote' | 'readonly'
export type ConnectionState = 'online' | 'degraded' | 'offline'

export class VersionConflictError extends Error {
  constructor(
    readonly serverUpdatedAt: string,
    message = '记录已被其他端修改',
  ) {
    super(message)
    this.name = 'VersionConflictError'
  }
}

export class RemoteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'RemoteError'
  }
}
