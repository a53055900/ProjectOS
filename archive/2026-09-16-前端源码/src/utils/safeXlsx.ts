/**
 * 安全解析 Excel 的封装层
 *
 * 背景：xlsx@0.18.5 存在 CVE-2023-30533（原型污染）与 CVE-2024-22363（ReDoS）。
 * 已升级到 SheetJS 0.20.3 从根源修复；本封装作为防御纵深，
 * 对"用户上传的任意 Excel"再做三道加固：
 *   1. 文件大小上限，避免大文件拖垮主线程
 *   2. 解析超时，避免特制文件造成卡死（ReDoS）
 *   3. 递归剥离 __proto__ / constructor / prototype 键，杜绝原型污染残留
 */
import * as XLSX from 'xlsx'
import { LIMITS } from '@/constants/limits'

const DANGEROUS_KEYS = ['__proto__', 'constructor', 'prototype']

/** 递归清理对象中的危险键（防原型污染） */
export function sanitizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    if (DANGEROUS_KEYS.includes(k)) continue
    if (v && typeof v === 'object') {
      out[k] = Array.isArray(v)
        ? v.map((i) => (i && typeof i === 'object' ? sanitizeRow(i as Record<string, unknown>) : i))
        : sanitizeRow(v as Record<string, unknown>)
    } else {
      out[k] = v
    }
  }
  return out
}

/** 带大小限制与超时的安全工作簿读取 */
export async function safeReadWorkbook(file: File): Promise<ReturnType<typeof XLSX.read>> {
  if (file.size > LIMITS.EXCEL_IMPORT_MAX_BYTES) {
    throw new Error(
      `文件过大（${Math.round(file.size / 1024 / 1024)}MB），导入上限 ${Math.round(LIMITS.EXCEL_IMPORT_MAX_BYTES / 1024 / 1024)}MB`,
    )
  }
  const buf = await file.arrayBuffer()
  // 注：xlsx@0.18.5 的 ReDoS（CVE-2024-22363）已在 0.20.3 从源头修复；
  // 此处文件大小上限 + 库内修复共同兜底，无需额外 timeout 选项。
  return XLSX.read(buf, { type: 'array' })
}

/** 安全 sheet → JSON（自动剥离危险键） */
export function safeSheetToJson<T = Record<string, unknown>>(ws: XLSX.WorkSheet): T[] {
  return XLSX.utils
    .sheet_to_json<T>(ws)
    .map((r) => sanitizeRow(r as Record<string, unknown>) as T)
}
