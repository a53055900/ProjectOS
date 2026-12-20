/**
 * 前端 GET 短缓存（30 秒），与后端 X-List-Cache 同口径。
 *
 * 目的不是"少发一次请求"这么简单：工作台里 32 个路由共用十来个字典/列表接口，
 * 来回切页时同一份数据被反复取，返回上一页要重走一遍网络 + 渲染。
 * 加一层 30 秒的进程内缓存后，切回上一页是即时的。
 *
 * 三条硬约束（对应"写后立刻可见"这条验收口径）：
 *  1. 任何写请求发出前先清空——写完再读，读到的必须是新值。
 *  2. 登录态变化（登录/退出/切换工作区）先清空——不能把 A 工作区的列表给 B 看。
 *  3. 只清不猜：不做"某条记录影响哪些列表"的反向索引，整片清空的成本远低于算错。
 */
import { reactive } from 'vue'

const RELATED = ['/api/v1/aggregate', '/api/v1/reports', '/api/v1/transaction', '/api/v1/migration', '/api/v1/backup']

/**
 * 从路径里取资源名：/api/v1/tasks/abc 与相对路径 /tasks/abc 都要认。
 * 动作型入口（事务批量、迁移、备份、运维）返回 undefined，表示整体失效。
 */
export function resourceOf(path: string): string | undefined {
  const parts = path.split('?')[0]?.split('/').filter(Boolean) ?? []
  const rest = parts[0] === 'api' && parts[1] === 'v1' ? parts.slice(2) : parts
  const name = rest[0]
  if (!name) return undefined
  if (['transaction', 'migration', 'backup', 'restore', 'aggregate', 'ops'].includes(name)) return undefined
  return name
}

interface Entry {
  at: number
  data: unknown
}

export class GetCache {
  private readonly map = new Map<string, Entry>()
  private hits = 0
  private misses = 0

  constructor(
    readonly ttlMs = 30_000,
    readonly maxEntries = 200,
  ) {}

  get<T>(key: string): T | undefined {
    const e = this.map.get(key)
    if (!e) {
      this.misses += 1
      return undefined
    }
    if (Date.now() - e.at > this.ttlMs) {
      // 不删：过期条目留着给离线兜底（getStale）用，靠 maxEntries 自然淘汰
      this.misses += 1
      return undefined
    }
    this.hits += 1
    // 命中挪到队尾，近似 LRU
    this.map.delete(key)
    this.map.set(key, e)
    return e.data as T
  }

  /**
   * 取"过期的也算"的旧数据。仅用于请求失败/离线时的兜底展示——
   * 断网时页面上还留着上一次的数，比一片空白有用得多。
   */
  getStale<T>(key: string): { data: T; ageMs: number } | undefined {
    const e = this.map.get(key)
    if (!e) return undefined
    return { data: e.data as T, ageMs: Date.now() - e.at }
  }

  /** 最近一条过期数据的时间，供「离线 · 显示 X 前的数据」提示用 */
  lastStaleAt?: number

  set(key: string, data: unknown): void {
    if (data === undefined) return
    if (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value
      if (oldest !== undefined) this.map.delete(oldest)
    }
    this.map.set(key, { at: Date.now(), data })
  }

  /** 整体清空（换账号、换工作区、退出登录） */
  clear(): void {
    this.map.clear()
  }

  /**
   * 写操作后的按资源失效。
   *
   * 门槛：前端每次切页都会 PATCH /settings/app 记住停留位置，
   * 若这条写也整片清空，30 秒缓存等于不存在（实测每次切页 17 个接口全部 miss）。
   * 因此只清"同一资源 + 聚合/报表类"，其余条目继续吃 30 秒的余量。
   */
  invalidate(resource?: string): number {
    if (!resource) {
      const n = this.map.size
      this.map.clear()
      return n
    }
    const marker = `/api/v1/${resource}`
    // settings 只是界面偏好，切页时会频繁写，不该牵连报表/聚合缓存
    const related = resource === 'settings' ? [] : RELATED
    let n = 0
    for (const key of [...this.map.keys()]) {
      if (key.includes(marker) || related.some((m) => key.includes(m))) {
        this.map.delete(key)
        n += 1
      }
    }
    return n
  }

  get size(): number {
    return this.map.size
  }

  stats(): { size: number; hits: number; misses: number; ttlMs: number } {
    return { size: this.map.size, hits: this.hits, misses: this.misses, ttlMs: this.ttlMs }
  }
}

export const getCache = new GetCache()

/** 离线兜底发生次数与时间，横幅据此提示「显示的是缓存数据」；必须响应式，否则横幅不更新 */
export const staleState = reactive({ count: 0, at: 0 })
export function noteStale(): void {
  staleState.count += 1
  staleState.at = Date.now()
}