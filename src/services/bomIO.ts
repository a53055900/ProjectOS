/**
 * 材料预算（BOM）Excel 导入 / 导出
 *
 * 和物料档案的区别：这里维护的是「某个项目要买多少」的计划量，
 * 到货 / 安装 / 调试 / 验收四率由台账与施工量自动回写，导入绝不覆盖。
 * 幂等键 = 名称 + 型号 + 规格，同键只更新计划数量与单价。
 */
import { db } from '@/database'
import { bomService } from './bomService'
import { TODAY } from '@/utils'
import type { BomItem, BomKind } from '@/models'

export interface BomImportRow {
  line: number
  name: string
  kind: BomKind
  brand?: string
  model?: string
  spec?: string
  unit: string
  planQty: number
  planPrice: number
  critical: boolean
}

export interface BomDiffRow extends BomImportRow {
  /** new = 新增；update = 已存在，只改计划量；same = 与现有完全一致；invalid = 不合法 */
  action: 'new' | 'update' | 'same' | 'invalid'
  reason?: string
  current?: { planQty: number; planPrice: number }
}

export interface BomDiff {
  rows: BomDiffRow[]
  add: number
  update: number
  same: number
  invalid: number
}

const HEADERS = [
  '名称*',
  '类型(设备/材料)',
  '品牌',
  '型号',
  '规格',
  '单位*',
  '计划数量*',
  '计划单价',
  '关键设备(是/否)',
] as const

const SAMPLE = ['网络球型摄像机', '设备', '海康威视', 'DS-2DE4425IW', '400万 25倍', '台', 12, 1850, '是']

const FIELD_OF: Record<string, keyof BomImportRow | 'criticalRaw'> = {
  名称: 'name',
  设备名称: 'name',
  材料名称: 'name',
  类型: 'kind',
  类别: 'kind',
  品牌: 'brand',
  型号: 'model',
  规格: 'spec',
  型号规格: 'spec',
  单位: 'unit',
  数量: 'planQty',
  计划数量: 'planQty',
  单价: 'planPrice',
  计划单价: 'planPrice',
  预算单价: 'planPrice',
  关键设备: 'criticalRaw',
  关键: 'criticalRaw',
}

const normKey = (k: string) => String(k ?? '').replace(/[*＊\s]/g, '').trim()

export function bomKey(b: { name: string; model?: string; spec?: string }): string {
  return `${(b.name || '').trim()}|${(b.model || '').trim()}|${(b.spec || '').trim()}`.toLowerCase()
}

/** 下载导入模版：表头 + 一行示例 + 填写说明 */
export async function exportBomTemplate(projectName: string): Promise<string> {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([HEADERS as unknown as string[], SAMPLE])
  ws['!cols'] = HEADERS.map((h) => ({ wch: Math.max(12, h.length * 2) }))
  XLSX.utils.book_append_sheet(wb, ws, '材料预算')
  const help = XLSX.utils.aoa_to_sheet([
    [`项目：${projectName}`],
    ['填写说明'],
    ['1. 带 * 的列必填：名称、单位、计划数量'],
    ['2. 类型填「设备」或「材料」，留空按材料处理'],
    ['3. 同名 + 同型号 + 同规格视为同一条，重复导入只更新计划数量与单价'],
    ['4. 到货 / 安装 / 调试 / 验收数量由系统按台账自动回写，导入不会覆盖'],
    ['5. 计划单价留空按 0 处理，不影响数量统计'],
  ])
  help['!cols'] = [{ wch: 62 }]
  XLSX.utils.book_append_sheet(wb, help, '说明')
  const name = `材料预算导入模版-${TODAY()}.xlsx`
  XLSX.writeFile(wb, name)
  return name
}

/** 导出当前项目的材料预算（含四率，用作对外核对 / 存档） */
export async function exportBom(projectId: string, projectName: string): Promise<string> {
  const XLSX = await import('xlsx')
  const items = await bomService.byProject(projectId)
  const head = [...HEADERS, '到货数量', '安装数量', '调试数量', '验收数量', '计划金额']
  const data = [
    head,
    ...items.map((b) => [
      b.name,
      b.kind === 'device' ? '设备' : '材料',
      b.brand ?? '',
      b.model ?? '',
      b.spec ?? '',
      b.unit,
      b.planQty,
      b.planPrice,
      b.critical ? '是' : '否',
      b.arrivedQty,
      b.installedQty,
      b.debuggedQty,
      b.acceptedQty,
      Math.round(b.planQty * b.planPrice * 100) / 100,
    ]),
  ]
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet(data)
  ws['!cols'] = head.map((h) => ({ wch: Math.max(12, h.length * 2) }))
  XLSX.utils.book_append_sheet(wb, ws, '材料预算')
  const safe = projectName.replace(/[\\/:*?"<>|]/g, '_')
  const name = `材料预算-${safe}-${TODAY()}.xlsx`
  XLSX.writeFile(wb, name)
  return name
}

/** 解析 Excel → 行（不落库） */
export async function parseBomFile(file: File): Promise<BomImportRow[]> {
  const XLSX = await import('xlsx')
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array' })
  const sheet = wb.Sheets[wb.SheetNames[0] ?? '']
  if (!sheet) throw new Error('文件里没有工作表')
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: true })
  const out: BomImportRow[] = []
  raw.forEach((r, i) => {
    const o: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(r)) {
      const f = FIELD_OF[normKey(k)]
      if (f) o[f] = v
    }
    const name = String(o.name ?? '').trim()
    const kindRaw = String(o.kind ?? '').trim()
    if (!name && !kindRaw) return
    out.push({
      line: i + 2,
      name,
      kind: /设备|device/i.test(kindRaw) ? 'device' : 'material',
      brand: String(o.brand ?? '').trim() || undefined,
      model: String(o.model ?? '').trim() || undefined,
      spec: String(o.spec ?? '').trim() || undefined,
      unit: String(o.unit ?? '').trim() || '个',
      planQty: Number(o.planQty) || 0,
      planPrice: Number(o.planPrice) || 0,
      critical: /^(是|yes|true|1|关键)$/i.test(String(o.criticalRaw ?? '').trim()),
    })
  })
  return out
}

/** 与现有清单对比，给出新增 / 更新 / 一致 / 不合法 */
/**
 * 精确键找不到时按名称兜底，两种历史情况都要认领，否则一键同步就会多出一条重复清单：
 *  ① 老行型号/规格都空 —— 直接认领并补齐；
 *  ② 勘察把型号填进了「规格」字段 —— 行的 spec 等于老行的 model，视为同一条。
 */
export function matchBom(
  map: Map<string, BomItem>,
  byName: Map<string, BomItem[]>,
  r: { name: string; model?: string; spec?: string },
): BomItem | undefined {
  const hit = map.get(bomKey(r))
  if (hit) return hit
  const list = byName.get((r.name || '').trim().toLowerCase()) ?? []
  const loose = list.filter((b) => !b.model && !b.spec)
  if (loose.length === 1) return loose[0]
  const alias = list.filter((b) => (b.model && b.model === r.spec) || (r.model && b.spec === r.model))
  return alias.length === 1 ? alias[0] : undefined
}
export const indexByName = (list: BomItem[]) => {
  const m = new Map<string, BomItem[]>()
  for (const b of list) {
    const k = (b.name || '').trim().toLowerCase()
    m.set(k, [...(m.get(k) ?? []), b])
  }
  return m
}

export async function diffBom(projectId: string, rows: BomImportRow[]): Promise<BomDiff> {
  const exist = await bomService.byProject(projectId)
  const byName = indexByName(exist)
  const map = new Map(exist.map((b) => [bomKey(b), b]))
  const seen = new Set<string>()
  const diffRows: BomDiffRow[] = rows.map((r) => {
    if (!r.name) return { ...r, action: 'invalid', reason: '缺少名称' }
    if (r.planQty <= 0) return { ...r, action: 'invalid', reason: '计划数量必须大于 0' }
    const key = bomKey(r)
    if (seen.has(key)) return { ...r, action: 'invalid', reason: '文件内重复（同名同型号同规格）' }
    seen.add(key)
    const hit = matchBom(map, byName, r)
    if (!hit) return { ...r, action: 'new' }
    const same = hit.planQty === r.planQty && Math.abs(hit.planPrice - r.planPrice) < 0.005
    return {
      ...r,
      action: same ? 'same' : 'update',
      current: { planQty: hit.planQty, planPrice: hit.planPrice },
    }
  })
  return {
    rows: diffRows,
    add: diffRows.filter((r) => r.action === 'new').length,
    update: diffRows.filter((r) => r.action === 'update').length,
    same: diffRows.filter((r) => r.action === 'same').length,
    invalid: diffRows.filter((r) => r.action === 'invalid').length,
  }
}

/** 落库：新增建档，已存在只改计划数量与单价（四率字段一律不动） */
export async function applyBomImport(projectId: string, rows: BomImportRow[]): Promise<{ created: number; updated: number }> {
  const exist = await bomService.byProject(projectId)
  const byName = indexByName(exist)
  const map = new Map(exist.map((b) => [bomKey(b), b]))
  let created = 0
  let updated = 0
  for (const r of rows) {
    if (!r.name || r.planQty <= 0) continue
    const hit = matchBom(map, byName, r)
    if (hit) {
      await bomService.update(hit.id, {
        planQty: r.planQty,
        planPrice: r.planPrice,
        unit: r.unit || hit.unit,
        model: hit.model || r.model,
        spec: hit.spec || r.spec,
      })
      updated++
      continue
    }
    await bomService.create({
      projectId,
      kind: r.kind,
      name: r.name,
      brand: r.brand,
      model: r.model,
      spec: r.spec,
      unit: r.unit,
      planQty: r.planQty,
      planPrice: r.planPrice,
      arrivedQty: 0,
      installedQty: 0,
      debuggedQty: 0,
      acceptedQty: 0,
      critical: r.critical,
    } as Omit<BomItem, 'id' | 'createdAt' | 'updatedAt'>)
    created++
  }
  // db 引用保留给后续扩展（例如回写物料档案 materialId）
  void db
  return { created, updated }
}