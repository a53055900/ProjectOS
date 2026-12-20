/**
 * RemoteDataSource（架构设计 5.2）
 *
 * HTTP 实现：注入 Idempotency-Key、解析 RFC 7807 错误包络、把 409 转成
 * 可识别的 VersionConflictError；5xx 与网络错误交给 connection.ts 驱动降级。
 */
import type { BaseEntity } from '@/models'
import { uid } from '@/utils'
import { fetchWithRetry, markNetworkFailure, markOnline, markServerFailure } from './connection'
import { getCache, noteStale, resourceOf } from './getCache'
import { RemoteError, VersionConflictError, type DataSource, type ListResult, type Query } from './types'

/** 基础路径：部署时由 nginx 反代 /api/v1/ 到 127.0.0.1:18083（见 deploy.sh） */
export const API_BASE = (import.meta as { env?: Record<string, string> }).env?.VITE_API_BASE ?? '/api/v1'

let csrfToken: string | null = null
let activeWorkspaceId: string | null = null
// 只在当前会话内保留未收到明确答复的过账。相同内容再次确认沿用原操作号。
const pendingStock = new Map<string, string>()

export function setRemoteSession(token: string | null): void {
  // 值没变就什么都不做：会话引导会在进入工作台时重复调用本函数，
  // 若每次都清缓存，30 秒缓存等于没有（实测切页依旧 17 次请求）。
  if (token === csrfToken) return
  csrfToken = token
  // 换账号/换会话：缓存里的列表可能属于上一个人，必须整片丢弃
  getCache.clear()
  pendingStock.clear()
  inflightGet.clear()
}

export function setRemoteWorkspace(id: string | null): void {
  if (id === activeWorkspaceId) return
  activeWorkspaceId = id
  // 换工作区同理：同一账户在不同工作区看到的项目/任务完全不同
  getCache.clear()
  pendingStock.clear()
  inflightGet.clear()
}

export async function uploadRemoteBlob(file: File | Blob, name = 'upload.bin'): Promise<{ id: string; name: string; mime: string; size: number }> {
  const form = new FormData()
  form.append('file', file, name)
  const headers: Record<string, string> = {}
  if (activeWorkspaceId) headers['X-ProjectOS-Workspace'] = activeWorkspaceId
  if (csrfToken) headers['X-ProjectOS-CSRF'] = csrfToken
  let res: Response
  try {
    // 手机照片 2–6MB，弱网下 5s 超时必然失败；这里给 60s 且只重试一次（内容寻址上传天然幂等）
    res = await fetchWithRetry(`${API_BASE}/blobs/upload`, { method: 'POST', body: form, headers, credentials: 'same-origin' }, { timeoutMs: 60_000, retries: 1 })
  } catch {
    throw new RemoteError(0, 'UPLOAD_NETWORK', '上传没成功：网络不稳或图片太大，换到信号好一点的地方再试一次')
  }
  if (res.status === 413) throw new RemoteError(413, 'UPLOAD_TOO_LARGE', '文件超过 50MB，请压缩后再传')
  if (!res.ok) throw new RemoteError(res.status, 'UPLOAD_FAILED', '文件上传失败，请重试')
  return await res.json() as { id: string; name: string; mime: string; size: number }
}

export function remoteBlobUrl(id: string): string {
  const ws = activeWorkspaceId ? `?ws=${encodeURIComponent(activeWorkspaceId)}` : ''
  return `${API_BASE}/blobs/${encodeURIComponent(id)}${ws}`
}

/** 列表用缩略图（服务端已生成 640px 版本，没有时自动回原图） */
export function remoteThumbUrl(id: string): string {
  const ws = activeWorkspaceId ? `?ws=${encodeURIComponent(activeWorkspaceId)}` : ''
  return `${API_BASE}/blobs/${encodeURIComponent(id)}/thumb${ws}`
}

/** Headers required when loading a protected blob from an image/file preview. */
export function remoteBlobHeaders(): Record<string, string> {
  const headers: Record<string, string> = {}
  if (activeWorkspaceId) headers['X-ProjectOS-Workspace'] = activeWorkspaceId
  if (csrfToken) headers['X-ProjectOS-CSRF'] = csrfToken
  return headers
}

/** 跨账号交接时，重新打开表单必须读取最新凭证。 */
export function refreshHandoff() {
  getCache.clear()
  inflightGet.clear()
}

function buildQuery(query: Query = {}): string {
  const p = new URLSearchParams()
  if (query.cursor) p.set('cursor', query.cursor)
  if (query.limit) p.set('limit', String(query.limit))
  if (query.offset) p.set('offset', String(query.offset))
  if (query.count) p.set('count', '1')
  if (query.q) p.set('q', query.q)
  if (query.sort) p.set('sort', query.sort)
  if (query.includeDeleted) p.set('includeDeleted', '1')
  if (query.filter) {
    for (const [k, v] of Object.entries(query.filter)) {
      if (v === undefined || v === null) continue
      if (typeof v === 'object' && ('gte' in v || 'lte' in v || 'in' in v || 'contains' in v)) {
        const c = v as { gte?: unknown; lte?: unknown; in?: unknown[]; contains?: string }
        if (c.gte !== undefined) p.set(`${k}.gte`, String(c.gte))
        if (c.lte !== undefined) p.set(`${k}.lte`, String(c.lte))
        if (c.in !== undefined) p.set(`${k}.in`, c.in.join(','))
        if (c.contains !== undefined) p.set(`${k}.contains`, c.contains)
      } else {
        p.set(k, String(v))
      }
    }
  }
  const s = p.toString()
  return s ? `?${s}` : ''
}

/**
 * 同 URL 的并发 GET 只发一次（单飞）。
 * 首屏挂载、路由切换、组件 watcher 同时触发时，同一份字典/列表常被请求两三次；
 * 合并后既省请求也避免「先后两个响应互相覆盖」的闪烁。
 */
const inflightGet = new Map<string, Promise<unknown>>()

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isGet = !init.method || init.method === 'GET'
  if (!isGet) {
    // 写请求先失效再发出：不回写、不等待。只失效同资源那一片，
    // 否则切页时那条 PATCH /settings/app 会把整片缓存清光。
    const multi = /^\/(stock-docs|stock-tx|payments|reports|orders|changes|tickets|settlements|acceptances|bom-items|work-qty)\b/.test(path)
    if(multi) getCache.clear()
    else getCache.invalidate(resourceOf(path))
    inflightGet.clear()
    try { return await doRequest<T>(path, init) } finally { if(multi){getCache.clear();inflightGet.clear()} }
  }
  // key 用完整接口路径（含 /api/v1 前缀），与后端失效标记同口径
  const key = `${activeWorkspaceId ?? ''}|${API_BASE}${path}`
  const cached = getCache.get<T>(key)
  if (cached !== undefined) return cached
  const hit = inflightGet.get(key)
  if (hit) return hit as Promise<T>
  const p = doRequest<T>(path, init)
    .catch((e) => {
      // 断网/超时：有旧数据就先把旧数据摆出来，别给用户一张空白页
      if (e instanceof RemoteError && e.status === 0) {
        const stale = getCache.getStale<T>(key)
        if (stale) {
          noteStale()
          return stale.data
        }
      }
      throw e
    })
    .then((data) => {
      if (inflightGet.get(key)===p) getCache.set(key, data)
      return data
    })
  inflightGet.set(key, p)
  const cleanup = () => { if (inflightGet.get(key)===p) inflightGet.delete(key) }
  void p.then(cleanup,cleanup)
  return p
}

async function doRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    // 无请求体时不设置 content-type：Fastify 对「JSON content-type + 空 body」的
    // 请求返回 400（FST_ERR_CTP_EMPTY_JSON_BODY），DELETE 等无体请求因此被拒
    ...(init.body !== undefined ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
    ...((init.headers as Record<string, string>) ?? {}),
  }
  if (activeWorkspaceId) headers['X-ProjectOS-Workspace'] = activeWorkspaceId
  if (csrfToken && init.method && init.method !== 'GET' && init.method !== 'HEAD') headers['X-ProjectOS-CSRF'] = csrfToken
  // 所有写接口都带幂等键（架构设计 4.1）
  if (init.method && init.method !== 'GET' && !headers['Idempotency-Key']) {
    headers['Idempotency-Key'] = uid('idem')
  }
  let res: Response
  try {
    res = await fetchWithRetry(`${API_BASE}${path}`, { ...init, headers, credentials: 'same-origin' })
  } catch (e) {
    markNetworkFailure()
    throw new RemoteError(0, 'NETWORK', e instanceof Error ? e.message : String(e))
  }

  if (res.ok) {
    if (res.status === 204) {
      markOnline()
      return undefined as T
    }
    // 防御：200 但返回的不是 JSON（如反代误配回退到 index.html）——
    // 按服务端异常处理，计数进降级状态机，而不是抛裸解析错误
    try {
      const parsed = (await res.json()) as T
      markOnline()
      return parsed
    } catch {
      markServerFailure()
      throw new RemoteError(res.status, 'BAD_CONTENT_TYPE', '响应不是有效的 JSON（网关配置可能错误）')
    }
  }

  // 4xx 不降级（需求 2.5.1：只有 5xx 连续 3 次才降级）
  if (res.status >= 500) markServerFailure()
  else markOnline()
  if (res.status === 401 && typeof window !== 'undefined') {
    setRemoteSession(null)
    window.dispatchEvent(new Event('projectos:auth-expired'))
  }

  let body: { error?: { code: string; message: string; details?: unknown } } = {}
  try {
    body = await res.json()
  } catch {
    body = {}
  }
  const err = body.error ?? { code: 'INTERNAL', message: res.statusText }
  if (res.status === 409 && err.code === 'VERSION_CONFLICT') {
    const details = err.details as { serverUpdatedAt?: string } | undefined
    throw new VersionConflictError(details?.serverUpdatedAt ?? '', err.message)
  }
  throw new RemoteError(res.status, err.code, err.message, err.details)
}


/**
 * 业务专用接口的统一出口（回款登记、项目重算等）。
 * 复用同一套 header 装配：工作区、CSRF、幂等键、401 失效广播，
 * 因此业务侧不需要自己拼 fetch，也不会漏掉幂等键导致重试重复记账。
 */
export async function apiPost<T>(path: string, body?: unknown, headersInit?: Record<string, string>): Promise<T> {
  if (path === '/stock-docs/post' && !headersInit) {
    const payload = JSON.stringify(body)
    const key = pendingStock.get(payload) ?? uid('idem')
    pendingStock.set(payload, key)
    const done = () => { if (pendingStock.get(payload) === key) pendingStock.delete(payload) }
    try {
      const result = await request<T>(path, {method:'POST',body:payload,headers:{'Idempotency-Key':key}})
      done()
      return result
    } catch (err) {
      if (err instanceof RemoteError && err.status >= 400 && err.status < 500) {
        done()
        throw err
      }
      // tsconfig lib 低于 ES2022，无法用 Error 的 options 参数传 cause，改为挂属性保留原始异常
      const wrapped = new Error('尚未收到入账确认。请保持本页和单据内容不变，联网后再次确认。若已刷新，请先查单据。')
      Object.assign(wrapped, { cause: err })
      throw wrapped
    }
  }
  return request<T>(path, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: headersInit,
  })
}

export async function apiGet<T>(path: string): Promise<T> {
  return request<T>(path, { method: 'GET' })
}

/** 403 且不是「还没设密码」——属于模块权限，读路径按空数据处理 */
function isModuleForbidden(e: unknown): boolean {
  return e instanceof RemoteError && e.status === 403 && e.code !== 'PASSWORD_SETUP_REQUIRED'
}

export function createRemoteDataSource<T extends BaseEntity>(
  resource: string,
  prefix: string,
  mode: 'remote' | 'readonly' = 'remote',
): DataSource<T> {
  return {
    mode,
    async list(query: Query = {}): Promise<ListResult<T>> {
      try {
        return await request<ListResult<T>>(`/${resource}${buildQuery(query)}`)
      } catch (e) {
        /* 模块级权限不足（员工账号看不到成本/设备等）：当作"没有数据"，
           不能把 403 抛到页面上——否则一线进来就是一张报错页。 */
        if (isModuleForbidden(e)) {
          console.warn('[remote] 无权读取', resource, (e as RemoteError).message)
          return { items: [], nextCursor: undefined } as ListResult<T>
        }
        throw e
      }
    },
    async get(id) {
      try {
        return await request<T>(`/${resource}/${encodeURIComponent(id)}`)
      } catch (e) {
        // 404 返回 undefined，与 Dexie 语义一致
        if (e instanceof RemoteError && e.status === 404) return undefined
        if (isModuleForbidden(e)) return undefined
        throw e
      }
    },
    async create(data) {
      const now = new Date().toISOString()
      const rec = { ...data, id: data.id ?? uid(prefix), createdAt: now, updatedAt: now } as unknown as T
      return request<T>(`/${resource}`, { method: 'POST', body: JSON.stringify(rec) })
    },
    async bulkCreate(rows) {
      const now = new Date().toISOString()
      const recs = rows.map((r) => ({
        ...r,
        id: r.id ?? uid(prefix),
        createdAt: now,
        updatedAt: now,
      })) as unknown as T[]
      // 迁移/导入走批量 upsert 通道，单批上限 2000（错误码表 PAYLOAD_TOO_LARGE）
      const BATCH = 500
      for (let i = 0; i < recs.length; i += BATCH) {
        const result = await request<{ succeeded: number; failed?: number; failures?: { index: number; message: string }[] }>(`/${resource}/batch`, {
          method: 'POST',
          body: JSON.stringify({ records: recs.slice(i, i + BATCH) }),
        })
        if (result.failed) {
          const first = result.failures?.[0]
          throw new RemoteError(422, 'BATCH_PARTIAL_FAILURE', first?.message ?? `${result.failed} 条记录未导入`, result.failures)
        }
      }
      return recs
    },
    async update(id, patch) {
      const cur = await this.get(id)
      return request<T>(`/${resource}/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: cur?.updatedAt ? { 'If-Match': `"${cur.updatedAt}"` } : {},
        body: JSON.stringify(patch),
      })
    },
    async remove(id) {
      await request<unknown>(`/${resource}/${encodeURIComponent(id)}`, { method: 'DELETE' })
    },
    async bulkRemove(ids) {
      for (const id of ids) await this.remove(id)
    },
    async clear() {
      // 服务端没有「清空表」语义（单用户共享库，误清不可逆），逐条软删
      const { items } = await this.list({ limit: 1000 })
      await this.bulkRemove(items.map((i) => i.id))
    },
    async count() {
      const { total } = await this.list({ limit: 1, ...({ count: 1 } as object) } as Query)
      if (typeof total === 'number') return total
      const { items } = await this.list({ limit: 1000 })
      return items.length
    },
  }
}
