import dayjs from 'dayjs'
import { LIMITS } from '@/constants/limits'

/* ------------------------------ ID ------------------------------ */

let seq = 0
export function uid(prefix = 'id'): string {
  seq += 1
  const rand = Math.random().toString(36).slice(2, 8)
  return `${prefix}_${Date.now().toString(36)}${seq.toString(36)}${rand}`
}

/** 生成业务编号：如 PRJ-2026-001 */
export function makeCode(prefix: string, n: number, width = 3): string {
  return `${prefix}-${dayjs().format('YYYY')}-${String(n).padStart(width, '0')}`
}

/* ------------------------------ 日期 ------------------------------ */

export const TODAY = () => dayjs().format('YYYY-MM-DD')

/** 今天日期（ISO YYYY-MM-DD）—— 统一替代散落的 `new Date().toISOString().slice(0,10)` */
export function todayISO(): string {
  return new Date().toISOString().slice(0, LIMITS.DATE_SLICE_LEN)
}

/** 取 ISO 时间戳的日期前缀（YYYY-MM-DD）；空值回退今天 */
export function datePrefix(iso?: string): string {
  return iso ? iso.slice(0, LIMITS.DATE_SLICE_LEN) : todayISO()
}

export function fmtDate(d?: string, pattern = 'YYYY-MM-DD'): string {
  if (!d) return '—'
  const m = dayjs(d)
  return m.isValid() ? m.format(pattern) : '—'
}

export function daysBetween(a: string, b: string): number {
  return dayjs(b).startOf('day').diff(dayjs(a).startOf('day'), 'day')
}

export function daysLeft(endDate?: string): number | null {
  if (!endDate) return null
  return dayjs(endDate).startOf('day').diff(dayjs().startOf('day'), 'day')
}

export function addDays(date: string, n: number): string {
  return dayjs(date).add(n, 'day').format('YYYY-MM-DD')
}

export function isOverdue(date?: string): boolean {
  if (!date) return false
  return dayjs(date).isBefore(dayjs().startOf('day'))
}

export function relativeDay(d?: string): string {
  if (!d) return '—'
  const diff = dayjs(d).startOf('day').diff(dayjs().startOf('day'), 'day')
  if (diff === 0) return '今天'
  if (diff === 1) return '明天'
  if (diff === -1) return '昨天'
  if (diff > 0) return `${diff} 天后`
  return `${Math.abs(diff)} 天前`
}

/* ------------------------------ 数值 / 金额 ------------------------------ */

export function n2(v: number): number {
  return Math.round(v * 100) / 100
}

export function money(v?: number, compact = false): string {
  const val = Number(v ?? 0)
  if (compact) {
    if (Math.abs(val) >= 100000000) return `${n2(val / 100000000)} 亿`
    if (Math.abs(val) >= 10000) return `${n2(val / 10000)} 万`
  }
  return `¥${val.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`
}

export function moneyShort(v?: number): string {
  const val = Number(v ?? 0)
  if (Math.abs(val) >= 10000) return `${n2(val / 10000)}万`
  return val.toLocaleString('zh-CN', { maximumFractionDigits: 0 })
}

export function percent(v?: number): string {
  return `${Math.round(Number(v ?? 0))}%`
}

/**
 * 夹取到区间内。非数字（undefined / null / NaN / 字符串）一律当 min 处理：
 * 服务端允许字段缺席，卡片上直接渲染 clamp(undefined) 会显示「NaN%」。
 */
export function clamp(v: number, min = 0, max = 100): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return min
  return Math.min(max, Math.max(min, n))
}

export function sum(list: number[]): number {
  return list.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0)
}

/* ------------------------------ 文本 ------------------------------ */

export function initials(name: string): string {
  if (!name) return '?'
  const cn = /[\u4e00-\u9fa5]/.test(name)
  return cn ? name.slice(-2) : name.slice(0, 2).toUpperCase()
}

export function pick<T>(arr: T[], i: number): T {
  return arr[Math.abs(Math.floor(i)) % arr.length]!
}

export function download(filename: string, data: Blob | string, mime = 'application/json') {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function formatBytes(size?: number): string {
  if (!size) return '—'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

/** 简易防抖 */
export function debounce<F extends (...args: never[]) => void>(fn: F, wait = 220) {
  let timer: ReturnType<typeof setTimeout> | null = null
  return (...args: Parameters<F>) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => fn(...args), wait)
  }
}
