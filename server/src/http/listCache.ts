/**
 * GET 列表接口的进程内短缓存（30 秒）。
 *
 * 为什么需要：弱电工作台是"读多写少"的形态——一个人翻项目、翻任务、翻报表，
 * 同一条 GET 请求在一分钟内会被不同页面、不同人反复取。每次都要过一遍 SQLite
 * 查询 + JSON 序列化 + 权限裁剪，CPU 全花在重复劳动上。
 *
 * 设计取舍：
 * - 按「工作区 + 账号 + 角色 + 完整 URL」做 key。不同工作区、不同账号、不同角色
 *   看到的数据可能不一样，绝不能串；URL 带查询参数一起进 key，筛选条件不同即不同条目。
 * - 写请求（POST/PATCH/DELETE/批量事务）成功后整个缓存清空。单机场景写操作稀少，
 *   与其维护"某条记录属于哪些 resource"的反向索引，不如整体失效——正确性优先，
 *   代价只是写完之后的那一次列表请求多查一遍库。
 * - 不做浏览器侧 Cache-Control：浏览器缓存没法被服务端清掉，写完后会读到旧值。
 *   命中与否只通过 X-List-Cache 响应头暴露，便于排查。
 * - 超长响应（>2MB）不缓存，避免少数大导出把内存顶起来。
 */

export interface ListCacheOptions {
  ttlMs?: number
  maxEntries?: number
  maxBytes?: number
}

interface Entry {
  body: string
  at: number
  hits: number
}

export class ListCache {
  private readonly map = new Map<string, Entry>()
  readonly ttlMs: number
  readonly maxEntries: number
  readonly maxBytes: number
  private hitCount = 0
  private missCount = 0

  constructor(opts: ListCacheOptions = {}) {
    this.ttlMs = opts.ttlMs ?? Number(process.env.PROJECTOS_LIST_CACHE_TTL_MS ?? 30_000)
    this.maxEntries = opts.maxEntries ?? 400
    this.maxBytes = opts.maxBytes ?? 2 * 1024 * 1024
  }

  get(key: string): string | null {
    const e = this.map.get(key)
    if (!e) {
      this.missCount += 1
      return null
    }
    if (Date.now() - e.at > this.ttlMs) {
      this.map.delete(key)
      this.missCount += 1
      return null
    }
    e.hits += 1
    this.hitCount += 1
    // 命中即刷新到队尾，近似 LRU
    this.map.delete(key)
    this.map.set(key, e)
    return e.body
  }

  set(key: string, body: string): void {
    if (body.length > this.maxBytes) return
    if (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value
      if (oldest !== undefined) this.map.delete(oldest)
    }
    this.map.set(key, { body, at: Date.now(), hits: 0 })
  }

  /** 写操作后整体失效，返回清掉的条目数（用于日志） */
  flush(): number {
    const n = this.map.size
    this.map.clear()
    return n
  }

  stats(): { size: number; ttlMs: number; hits: number; misses: number } {
    return { size: this.map.size, ttlMs: this.ttlMs, hits: this.hitCount, misses: this.missCount }
  }
}

export const listCache = new ListCache()

/** 不参与缓存的前缀：会话、文件、管理后台、迁移、探针 */
const SKIP_PREFIXES = ['/api/v1/auth', '/api/v1/blobs', '/api/v1/admin', '/api/v1/migration', '/health', '/api/v1/workspaces']

export function cacheablePath(url: string): boolean {
  const pathname = url.split('?')[0] ?? ''
  if (!pathname.startsWith('/api/v1/')) return false
  return !SKIP_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/') || pathname.startsWith(p))
}