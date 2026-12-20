/**
 * 降级状态机（架构设计 5.6，对齐需求 2.5.1 的触发条件）
 *
 * online → degraded → offline 三态：
 *   网络错误 / 5s 超时        → 立即 offline
 *   5xx                      → 连续 3 次才 offline（偶发失败不算）
 *   4xx（400/404/422）        → 只报错，不降级
 *   间歇断网                 → 退避重试 2 次（0.5s / 1.5s），仍失败才降级
 *   429（网关限流）           → 同一套退避重试，请求未进后端，重发安全
 *
 * degraded 不切 UI，只有 offline 才显示顶部提示条。
 */
import { ref, computed } from 'vue'
import type { ConnectionState } from './types'

const TIMEOUT_MS = 5000
const MAX_CONSECUTIVE_5XX = 3
const RETRY_BACKOFF_MS = [500, 1500]

export const connectionState = ref<ConnectionState>('online')
export const lastErrorAt = ref<number>(0)

const consecutive5xx = { n: 0 }

/** 任何 2xx 都清零并恢复在线 */
export function markOnline(): void {
  consecutive5xx.n = 0
  if (connectionState.value !== 'online') {
    connectionState.value = 'online'
    lastErrorAt.value = Date.now()
  }
}

/** 网络层失败（fetch 抛错 / 超时）——立即离线 */
export function markNetworkFailure(): void {
  connectionState.value = 'offline'
  lastErrorAt.value = Date.now()
}

/** 5xx 计数；连续 3 次才降级 */
export function markServerFailure(): void {
  consecutive5xx.n += 1
  if (consecutive5xx.n >= MAX_CONSECUTIVE_5XX) {
    connectionState.value = 'offline'
    lastErrorAt.value = Date.now()
  } else {
    connectionState.value = 'degraded'
  }
}

export const isOffline = computed(() => connectionState.value === 'offline')
export const isDegraded = computed(() => connectionState.value === 'degraded')

export interface RetryOptions {
  /** 单次请求超时；上传大文件用 60s，默认 5s */
  timeoutMs?: number
  /** 失败后重试几次；默认 2 次（0.5s / 1.5s） */
  retries?: number
}

/**
 * 带超时与指数退避的 fetch 包装。
 * 超时用 AbortController 实现，不能依赖 fetch 自身的无超时行为。
 * r202：超时与重试次数可按请求覆盖——5s 对 3MB 手机照片上传太短，
 * 之前弱网一上传就报「上传失败」，其实是超时。
 */
export async function fetchWithRetry(input: string, init: RequestInit = {}, opts: RetryOptions = {}): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS
  const maxRetries = opts.retries ?? RETRY_BACKOFF_MS.length
  const backoff = (i: number) => RETRY_BACKOFF_MS[Math.min(i, RETRY_BACKOFF_MS.length - 1)]!
  let lastErr: unknown
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(input, { ...init, signal: controller.signal })
      clearTimeout(timer)
      // 429 = 被网关限流，请求根本没进后端（nginx limit_req 直接拒），等一下重发是安全的。
      // 办公网多人共用一个出口 IP，共享 30r/s 的额度，页面一次要拉十几条列表，很容易撞上，
      // 不重试就会整页「页面渲染出错」。
      if (res.status === 429 && attempt < maxRetries) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 3000) : backoff(attempt)
        await new Promise((r) => setTimeout(r, wait))
        continue
      }
      return res
    } catch (e) {
      clearTimeout(timer)
      lastErr = e
      // 退避重试 2 次；离线中不重试（无意义的等待）
      if (connectionState.value === 'offline') break
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, backoff(attempt)))
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
}

/* 浏览器原生联网状态：断网立刻置 offline，恢复时标记在线（随后首个请求会再校准） */
if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => markNetworkFailure())
  window.addEventListener('online', () => markOnline())
}
