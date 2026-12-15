import * as XLSX from 'xlsx'
import { db, TABLE_NAMES, table, type TableName } from '@/database/db'
import { download } from '@/utils'
import { translateRow, untranslateRow, headerOnlyRow, TABLE_LABELS, TABLE_NAME_BY_LABEL } from '@/constants/fieldLabels'
import { safeReadWorkbook, safeSheetToJson } from '@/utils/safeXlsx'
import { todayISO, datePrefix } from '@/utils'

export interface Snapshot {
  app: 'projectos-construction'
  version: 1
  exportedAt: string
  data: Record<string, unknown[]>
  blobs?: { id: string; name: string; mime: string; size: number; createdAt: string; base64: string }[]
}

/** ---------- JSON 备份 ---------- */

export async function exportSnapshot(withBlobs = true): Promise<Snapshot> {
  const data: Record<string, unknown[]> = {}
  for (const name of TABLE_NAMES) data[name] = await table(name).toArray()
  const snap: Snapshot = {
    app: 'projectos-construction',
    version: 1,
    exportedAt: new Date().toISOString(),
    data,
  }
  if (withBlobs) {
    const all = await db.blobs.toArray()
    snap.blobs = await Promise.all(
      all.map(async (b) => ({
        id: b.id,
        name: b.name,
        mime: b.mime,
        size: b.size,
        createdAt: b.createdAt,
        base64: await blobToBase64(b.blob),
      })),
    )
  }
  return snap
}

export function downloadSnapshot(snap: Snapshot) {
  download(`工程项目中台-备份-${datePrefix(snap.exportedAt)}.json`, JSON.stringify(snap))
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result).split(',')[1] ?? '')
    fr.onerror = reject
    fr.readAsDataURL(blob)
  })
}

function base64ToBlob(base64: string, mime: string): Blob {
  const bin = atob(base64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: mime })
}

export type ImportMode = 'replace' | 'merge'

export async function importSnapshot(file: File, mode: ImportMode = 'replace'): Promise<{ tables: number; blobs: number }> {
  const text = await file.text()
  const snap = JSON.parse(text) as Snapshot
  if (!snap || snap.app !== 'projectos-construction' || !snap.data) throw new Error('不是有效的备份文件')

  let tables = 0
  await db.transaction('rw', [db.blobs, ...TABLE_NAMES.map((n) => table(n))], async () => {
    for (const name of TABLE_NAMES) {
      const rows = snap.data[name]
      if (!Array.isArray(rows) || !rows.length) continue
      if (mode === 'replace') await table(name).clear()
      await table(name).bulkPut(rows as unknown[])
      tables += 1
    }
    if (snap.blobs?.length) {
      if (mode === 'replace') await db.blobs.clear()
      await db.blobs.bulkPut(
        snap.blobs.map((b) => ({
          id: b.id,
          name: b.name,
          mime: b.mime,
          size: b.size,
          createdAt: b.createdAt,
          blob: base64ToBlob(b.base64, b.mime),
        })),
      )
    }
  })
  return { tables, blobs: snap.blobs?.length ?? 0 }
}

/** ---------- Excel 导出 ---------- */

export async function exportExcel(): Promise<void> {
  const wb = XLSX.utils.book_new()
  for (const name of TABLE_NAMES) {
    const rows = (await table(name).toArray()).map((r) =>
      translateRow(name, flatten(r as Record<string, unknown>) as Record<string, unknown>),
    )
    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [headerOnlyRow(name)])
    XLSX.utils.book_append_sheet(wb, ws, TABLE_LABELS[name] ?? name)
  }
  XLSX.writeFile(wb, `工程项目中台-数据-${todayISO()}.xlsx`)
}

function flatten(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    out[k] = v && typeof v === 'object' ? JSON.stringify(v) : v
  }
  return out
}

/** ---------- Excel 导入 ---------- */

export async function importExcel(file: File, mode: ImportMode = 'merge'): Promise<string[]> {
  const wb = await safeReadWorkbook(file)
  const done: string[] = []
  for (const sheet of wb.SheetNames) {
    // 兼容中文 sheet 名（导出时用的）与原始英文表名
    const name = TABLE_NAME_BY_LABEL[sheet] ?? (TABLE_NAMES.includes(sheet as TableName) ? (sheet as TableName) : null)
    if (!name) continue
    const rows = safeSheetToJson<Record<string, unknown>>(wb.Sheets[sheet]!)
    if (!rows.length) continue
    const parsed = rows.map((r) => untranslateRow(name, unflatten(r)))
    if (mode === 'replace') await table(name).clear()
    await table(name).bulkPut(parsed as unknown[])
    done.push(name)
  }
  return done
}

function unflatten(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    if (typeof v === 'string' && (v.startsWith('{') || v.startsWith('['))) {
      try {
        out[k] = JSON.parse(v)
        continue
      } catch {
        /* 保持原值 */
      }
    }
    out[k] = v
  }
  return out
}

/** ---------- CSV 导出 ---------- */

export async function exportCsv(name: TableName): Promise<void> {
  const rows = (await table(name).toArray()).map((r) =>
    translateRow(name, flatten(r as Record<string, unknown>) as Record<string, unknown>),
  )
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [headerOnlyRow(name)])
  const csv = XLSX.utils.sheet_to_csv(ws)
  // 前置 UTF-8 BOM，避免 Excel 打开中文乱码；表头改为中文
  download(`工程项目中台-${TABLE_LABELS[name] ?? name}.csv`, '﻿' + csv, 'text/csv;charset=utf-8')
}

/** ---------- 重置 ---------- */

export async function resetAll(): Promise<void> {
  // 仅清空业务数据与二进制，保留系统设置（单位名称 / 主题等），避免重置后丢失个性化配置
  await db.transaction('rw', [db.blobs, ...TABLE_NAMES.map((n) => table(n))], async () => {
    for (const name of TABLE_NAMES) await table(name).clear()
    await db.blobs.clear()
  })
}
