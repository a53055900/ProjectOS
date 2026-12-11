import * as XLSX from 'xlsx'
import { db, TABLE_NAMES, table, type TableName } from '@/database/db'
import { remoteBlobUrl, uploadRemoteBlob } from '@/data/remote'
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
        base64: await blobToBase64(await fetchRemoteOrLocalBlob(String(b.id), (b as { blob?: Blob }).blob)),
      })),
    )
  }
  return snap
}

async function fetchRemoteOrLocalBlob(id: string, local?: Blob): Promise<Blob> {
  if (local) return local
  const response = await fetch(remoteBlobUrl(id), { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`无法读取服务器文件：${id}`)
  return response.blob()
}

export function downloadSnapshot(snap: Snapshot) {
  download(`弱电项目工作台-备份-${datePrefix(snap.exportedAt)}.json`, JSON.stringify(snap))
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
  if (mode === 'replace') throw new Error('为避免部分失败造成服务器数据丢失，服务器模式暂不支持覆盖导入；请选择合并导入')
  const text = await file.text()
  const snap = JSON.parse(text) as Snapshot
  if (!snap || snap.app !== 'projectos-construction' || !snap.data) throw new Error('不是有效的备份文件')

  let tables = 0
  for (const name of TABLE_NAMES) {
    const rows = snap.data[name]
    if (!Array.isArray(rows) || !rows.length) continue
    await table(name).bulkPut(rows as never[])
    tables += 1
  }
  if (snap.blobs?.length) {
    const ids = new Map<string, string>()
    for (const b of snap.blobs) {
      const uploaded = await uploadRemoteBlob(base64ToBlob(b.base64, b.mime), b.name)
      ids.set(b.id, uploaded.id)
    }
    for (const name of ['docs', 'photos'] as const) {
      const rows = (snap.data[name] ?? []) as Array<Record<string, unknown>>
      const updated = rows.map((row) => ({ ...row, fileId: ids.get(String(row.fileId)) ?? row.fileId }))
      if (updated.length) await table(name).bulkPut(updated as never[])
    }
  }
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
  XLSX.writeFile(wb, `弱电项目工作台-数据-${todayISO()}.xlsx`)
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
  if (mode === 'replace') throw new Error('为避免部分失败造成服务器数据丢失，服务器模式暂不支持覆盖导入；请选择合并导入')
  const wb = await safeReadWorkbook(file)
  const done: string[] = []
  for (const sheet of wb.SheetNames) {
    // 兼容中文 sheet 名（导出时用的）与原始英文表名
    const name = TABLE_NAME_BY_LABEL[sheet] ?? (TABLE_NAMES.includes(sheet as TableName) ? (sheet as TableName) : null)
    if (!name) continue
    const rows = safeSheetToJson<Record<string, unknown>>(wb.Sheets[sheet]!)
    if (!rows.length) continue
    const parsed = rows.map((r) => untranslateRow(name, unflatten(r)))
    await table(name).bulkPut(parsed as never[])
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
  download(`弱电项目工作台-${TABLE_LABELS[name] ?? name}.csv`, '﻿' + csv, 'text/csv;charset=utf-8')
}

/** ---------- 重置 ---------- */

export async function resetAll(): Promise<void> {
  // 仅清空业务数据与二进制，保留系统设置（单位名称 / 主题等），避免重置后丢失个性化配置
  for (const name of TABLE_NAMES) await table(name).clear()
}
