/**
 * 物料档案 Excel 导入 / 导出。
 *
 * 只做「基础资料」的批量维护，不带库存流水：
 * 期初库存只用于新物料第一次建档（老物料不会被覆盖，避免把库存改乱）；
 * 真正影响库存的必须是入库单 / 盘点单。
 */
import { db } from '@/database'
import { materialService } from './materialService'
import { n2, TODAY } from '@/utils'
import { MATERIAL_CATEGORIES, isMaterialEnabled, type Material } from '@/models'

export interface MaterialImportRow {
  code: string
  name: string
  category: string
  brand?: string
  spec?: string
  unit: string
  barcode?: string
  refPrice?: number
  stock?: number
  safeStock?: number
  remark?: string
  enabled?: boolean
}

export interface MaterialImportResult {
  created: number
  updated: number
  skipped: Array<{ line: number; reason: string }>
}

const HEADERS = [
  '物料编码*',
  '物料名称*',
  '分类',
  '品牌',
  '型号规格',
  '计量单位*',
  '条形码',
  '参考单价',
  '期初库存(仅新建)',
  '安全库存',
  '备注',
  '启用(是/否)',
] as const

const SAMPLE = ['CAM-001', '示例-网络摄像机', '摄像机及监控设备', '海康威视', 'DS-2CD3T46', '台', '6901234567890', 320, 0, 2, '示例行，可删除', '是']

/** 表头 → 字段，容忍用户改顺序、少列 */
const FIELD_OF: Record<string, keyof MaterialImportRow> = {
  物料编码: 'code',
  编码: 'code',
  物料名称: 'name',
  名称: 'name',
  分类: 'category',
  类别: 'category',
  品牌: 'brand',
  型号规格: 'spec',
  规格: 'spec',
  型号: 'spec',
  计量单位: 'unit',
  单位: 'unit',
  条形码: 'barcode',
  条码: 'barcode',
  参考单价: 'refPrice',
  参考采购价: 'refPrice',
  期初库存: 'stock',
  '期初库存(仅新建)': 'stock',
  库存: 'stock',
  安全库存: 'safeStock',
  库存预警下限: 'safeStock',
  备注: 'remark',
  启用: 'enabled',
}

function normKey(k: string): string {
  return String(k ?? '')
    .replace(/[*＊\s]/g, '')
    .trim()
}

/** 导出导入模版（含一行示例 + 分类下拉说明） */
export async function exportMaterialTemplate(): Promise<string> {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([HEADERS as unknown as string[], SAMPLE])
  ws['!cols'] = HEADERS.map((h) => ({ wch: Math.max(12, h.length * 2) }))
  XLSX.utils.book_append_sheet(wb, ws, '物料档案')
  const dict = XLSX.utils.aoa_to_sheet([
    ['分类字典（可自定义，但建议先用这些）'],
    ...MATERIAL_CATEGORIES.map((c) => [c]),
    [],
    ['填写说明'],
    ['1. 带 * 的列必填；物料编码必须唯一，重复的编码会走更新而不是新建'],
    ['2. 期初库存只对「新建物料」生效，已有物料不会被覆盖，避免把库存改乱'],
    ['3. 计量单位填「台/套」的物料自动按台（序列号）管理，出入库时会建设备台账'],
    ['4. 参考单价用于成本参考，实际成本以入库单为准'],
  ])
  dict['!cols'] = [{ wch: 42 }]
  XLSX.utils.book_append_sheet(wb, dict, '分类与说明')
  const name = `物料导入模版-${TODAY()}.xlsx`
  XLSX.writeFile(wb, name)
  return name
}

/** 导出当前物料档案（用于备份或交接） */
export async function exportMaterials(list?: Material[]): Promise<string> {
  const XLSX = await import('xlsx')
  const rows = list ?? (await db.materials.toArray())
  const data = [
    HEADERS as unknown as string[],
    ...rows.map((m) => [
      m.code,
      m.name,
      m.category ?? '',
      m.brand ?? '',
      m.spec ?? '',
      m.unit,
      m.barcode ?? '',
      m.refPrice ?? m.unitPrice ?? 0,
      m.stock ?? 0,
      m.safeStock ?? 0,
      m.remark ?? '',
      isMaterialEnabled(m) ? '是' : '否',
    ]),
  ]
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet(data)
  ws['!cols'] = HEADERS.map((h) => ({ wch: Math.max(12, h.length * 2) }))
  XLSX.utils.book_append_sheet(wb, ws, '物料档案')
  const name = `物料档案-${TODAY()}.xlsx`
  XLSX.writeFile(wb, name)
  return name
}

/** 解析 Excel（.xlsx/.xls/.csv）为物料行 */
export async function parseMaterialFile(file: File): Promise<MaterialImportRow[]> {
  const XLSX = await import('xlsx')
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array' })
  const sheet = wb.Sheets[wb.SheetNames[0] ?? '']
  if (!sheet) throw new Error('文件里没有工作表')
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: true })
  return raw
    .map((r) => {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(r)) {
        const field = FIELD_OF[normKey(k)]
        if (field) out[field] = v
      }
      return {
        code: String(out.code ?? '').trim(),
        name: String(out.name ?? '').trim(),
        category: String(out.category ?? '').trim() || '其他材料',
        brand: String(out.brand ?? '').trim() || undefined,
        spec: String(out.spec ?? '').trim() || undefined,
        unit: String(out.unit ?? '').trim() || '个',
        barcode: String(out.barcode ?? '').trim() || undefined,
        refPrice: out.refPrice === '' || out.refPrice == null ? undefined : n2(Number(out.refPrice)),
        stock: out.stock === '' || out.stock == null ? undefined : n2(Number(out.stock)),
        safeStock: out.safeStock === '' || out.safeStock == null ? undefined : n2(Number(out.safeStock)),
        remark: String(out.remark ?? '').trim() || undefined,
        enabled: !/^(否|no|false|0|停用)$/i.test(String(out.enabled ?? '是').trim()),
      } as MaterialImportRow
    })
    .filter((r) => r.code || r.name)
}

/** 落库：同编码更新基础信息（不动库存），新编码建档 */
export async function applyMaterialImport(rows: MaterialImportRow[]): Promise<MaterialImportResult> {
  const existing = await db.materials.toArray()
  const byCode = new Map(existing.map((m) => [m.code, m]))
  const result: MaterialImportResult = { created: 0, updated: 0, skipped: [] }
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!
    const line = i + 2
    if (!r.code) {
      result.skipped.push({ line, reason: '缺少物料编码' })
      continue
    }
    if (!r.name) {
      result.skipped.push({ line, reason: '缺少物料名称' })
      continue
    }
    const hit = byCode.get(r.code)
    if (hit) {
      await materialService.update(hit.id, {
        name: r.name,
        category: r.category,
        brand: r.brand ?? hit.brand,
        spec: r.spec ?? hit.spec,
        unit: r.unit,
        barcode: r.barcode ?? hit.barcode,
        refPrice: r.refPrice ?? hit.refPrice,
        safeStock: r.safeStock ?? hit.safeStock,
        remark: r.remark ?? hit.remark,
        enabled: r.enabled,
      })
      result.updated++
      continue
    }
    await materialService.create({
      code: r.code,
      name: r.name,
      category: r.category,
      brand: r.brand,
      spec: r.spec,
      unit: r.unit,
      barcode: r.barcode,
      refPrice: r.refPrice,
      stock: r.stock ?? 0,
      safeStock: r.safeStock ?? 0,
      unitPrice: r.refPrice ?? 0,
      remark: r.remark,
      enabled: r.enabled,
    })
    result.created++
  }
  return result
}