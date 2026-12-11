/**
 * 数据迁移编排（架构设计 §6 · MIG-01..MIG-10）
 * 浏览器 IndexedDB → 服务端。分五步：prepare → 按 T0–T5 分层批量上传 →
 * blob 上传 → verify 六项校验 → 出报告。全程幂等可断点续跑：
 *   - jobId 落 localStorage，重跑沿用同一 jobId
 *   - batchId 确定性生成（jobId:表:批序），服务端按 batchId 回放去重
 */
import { db, TABLE_NAMES, table } from '@/database/db'
import { fetchWithRetry, markNetworkFailure } from '@/data/connection'

const API = import.meta.env?.VITE_API_BASE ?? '/api/v1'
const JOB_KEY = 'projectos.migration.jobId'
const BATCH = 500

export interface MigrationProgress {
  phase: 'prepare' | 'data' | 'blobs' | 'verify' | 'done' | 'error'
  table?: string
  tier?: string
  done: number
  total: number
  message?: string
}

export interface MigrationReport {
  passed: boolean
  checks: { name: string; passed: boolean; detail?: string }[]
  localCounts: Record<string, number>
  serverCounts: Record<string, number>
}

function jobId(): string {
  let id = localStorage.getItem(JOB_KEY)
  if (!id) {
    id = `mig_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    localStorage.setItem(JOB_KEY, id)
  }
  return id
}

function resetJobId() {
  localStorage.removeItem(JOB_KEY)
}

async function api<T>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  const res = await fetchWithRetry(`${API}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  // 429：按服务端 Retry-After 退避后重试一次（迁移本身可能触发限流）
  if (res.status === 429) {
    const wait = Math.min(Number(res.headers.get('retry-after') ?? 10), 30)
    await new Promise((r) => setTimeout(r, wait * 1000))
    const retry = await fetchWithRetry(`${API}${path}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const json = (await retry.json()) as T
    return json
  }
  const json = (await res.json()) as T
  return json
}

/** 服务端业务表是否全空（迁移前置探测，P0 自动提示用） */
export async function serverIsEmpty(): Promise<boolean> {
  try {
    const res = await fetchWithRetry(`${API}/admin/status`, { method: 'GET' })
    if (!res.ok) return false
    const st = (await res.json()) as { data?: { recordCounts?: Record<string, number> } }
    const counts = st.data?.recordCounts ?? {}
    // 任一业务表有数据即视为非空
    return Object.values(counts).every((n) => !n || n === 0)
  } catch {
    return false // 连不上按「不可迁移」处理，不触发提示
  }
}

export async function localHasData(): Promise<boolean> {
  for (const name of TABLE_NAMES) {
    if (name === 'auditLogs') continue
    if ((await table(name).count()) > 0) return true
  }
  return false
}

interface PrepareResult {
  jobId: string
  // 服务端 buildPlan() 返回的 tables 元素是对象 {resource, table, local}；
  // 兼容字符串形态以防两端演进不一致
  plan: { tier: string; tables: Array<string | { table: string }> }[]
  conflicts?: unknown
}

/** 主流程：迁移本地全部业务数据到服务端 */
export async function runMigration(
  onProgress: (p: MigrationProgress) => void,
): Promise<MigrationReport> {
  const id = jobId()
  const localCounts: Record<string, number> = {}
  for (const name of TABLE_NAMES) localCounts[name] = await table(name).count()
  const total = Object.values(localCounts).reduce((a, b) => a + b, 0)

  // 1. prepare：拿分层计划
  onProgress({ phase: 'prepare', done: 0, total })
  const prep = await api<PrepareResult>('/migration/prepare', { jobId: id, localCounts })

  // 2. 数据：T0–T5 逐表分批
  let done = 0
  for (const tier of prep.plan ?? []) {
    for (const t of tier.tables ?? []) {
      // P0 修复：tables 元素是 {resource, table, local} 对象，取 .table 作为表名
      const name = typeof t === 'string' ? t : t.table
      const rows = (await table(name as never).toArray()) as { id: string }[]
      for (let i = 0; i < rows.length; i += BATCH) {
        const chunk = rows.slice(i, i + BATCH)
        await api('/migration/batch', {
          jobId: id,
          batchId: `${id}:${name}:${Math.floor(i / BATCH)}`,
          table: name,
          records: chunk,
        })
        done += chunk.length
        onProgress({ phase: 'data', table: name, tier: tier.tier, done, total })
        // 主线程让位：批量导入期间保持 UI 可响应（MIG-07）
        await new Promise((r) => setTimeout(r, 0))
      }
    }
  }

  // 3. blobs：走 multipart 内容寻址上传
  const blobs = await db.blobs.toArray()
  onProgress({ phase: 'blobs', done, total: total + blobs.length })
  for (const b of blobs) {
    try {
      const fd = new FormData()
      const file = new File([b.blob], b.name || 'blob', { type: b.mime || 'application/octet-stream' })
      fd.append('file', file)
      if (b.id) fd.append('id', b.id)
      await fetchWithRetry(`${API}/blobs/upload`, { method: 'POST', body: fd })
    } catch {
      // 单个 blob 失败不阻断整体迁移，verify 的文件完整性检查会兜底报告
    }
  }

  // 4. verify：六项校验
  onProgress({ phase: 'verify', done, total })
  // 服务端 verify 是 migration 全链路里唯一把响应包在 { data: ... } 里的端点
  // （prepare/batch 均平铺返回）。不解包的话 rep.passed 恒为 undefined，
  // 前端永远显示「存在未通过的校验项」——这里做防御式解包，两种形态都兼容。
  const raw = await api<MigrationReport | { data: MigrationReport }>('/migration/verify', { jobId: id, localCounts })
  const rep = ((raw as { data?: MigrationReport })?.data ?? raw) as MigrationReport
  onProgress({ phase: 'done', done: total, total })
  if (rep.passed) resetJobId()
  return rep
}

/** 迁移失败后重置（回到初始态，可重新开始） */
export function abortMigration() {
  resetJobId()
}

export { markNetworkFailure }
