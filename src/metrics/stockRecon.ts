/**
 * 账实对账（05 包 B1/B5 配套）
 *
 * 档案上的 `stock` 是存下来的数字，流水才是事实。两者对不上时，
 * 这里给出「档案数 / 流水结存 / 差额 / 缺单据笔数 / 建议动作」，
 * 由使用者决定走盘点单（调档案）还是补单（补流水）——不在这里偷偷改数。
 *
 * 口径与 inventoryService.discrepancies 完全一致：
 * 只有「内部仓之间」的移动才计入总量；没有仓位维度的老流水不计入，单独记 missing。
 */
import {
  WAREHOUSE_MAIN,
  WAREHOUSE_REPAIR,
  WAREHOUSE_DAMAGED,
  isProjectWarehouse,
} from '@/models/entities/material'

const QUARANTINE_POINTS: string[] = [WAREHOUSE_REPAIR, WAREHOUSE_DAMAGED]

export type ReconMaterial = {
  id: string
  code?: string
  name?: string
  unit?: string
  stock?: number
}
export type ReconTx = {
  materialId?: string
  type?: string
  quantity?: number
  toWhere?: string
  fromWhere?: string
  projectId?: string
  docId?: string
  date?: string
}

export type ReconRow = {
  materialId: string
  code: string
  name: string
  unit: string
  /** 档案上的库存数 */
  stock: number
  /** 按流水推出来的结存 */
  ledger: number
  /** 档案 − 流水 */
  diff: number
  /** 流水条数 */
  txn: number
  /** 有入库流水但没有对应单据的笔数 */
  noDoc: number
  /** 缺仓位维度、无法计入结存的老流水笔数 */
  missing: number
  /** 一句话建议 */
  advice: string
}

const round = (n: number) => Math.round(n * 100) / 100

function isInternal(w: string): boolean {
  return w === WAREHOUSE_MAIN || isProjectWarehouse(w) || QUARANTINE_POINTS.includes(w)
}

/** 只看「进出总量」：内部仓之间搬仓为 0，进出公司边界才算增减 */
function deltaOf(tx: ReconTx): number | null {
  const to = tx.toWhere ?? ''
  const from = tx.fromWhere ?? ''
  // 报销/领用这类既有 from 又有 to 且两端都在体系内的，按两端判定
  if (to && from && (isInternal(to) || isInternal(from))) {
    return (Number(isInternal(to)) - Number(isInternal(from))) * Number(tx.quantity ?? 0)
  }
  // 只有一端：交给类型判断
  switch (tx.type) {
    case 'in':
      return isInternal(to) ? Number(tx.quantity ?? 0) : null
    case 'issue':
      // 项目仓 → 消耗点：货离开公司
      return -Number(tx.quantity ?? 0)
    case 'return':
      return Number(tx.quantity ?? 0)
    case 'out':
      return to && isInternal(to) ? -Number(tx.quantity ?? 0) : null
    case 'transfer':
      // 搬仓，总量不变
      return to && isInternal(to) ? 0 : null
    default:
      return null
  }
}

function adviceOf(r: { stock: number; ledger: number; diff: number; txn: number; noDoc: number; missing: number }): string {
  if (r.missing > 0) return `${r.missing} 笔老流水没有仓位，先补仓位再看差额`
  if (r.noDoc > 0) return `${r.noDoc} 笔入库没有单据，补建入库单或做期初`
  if (r.txn === 0 && r.stock > 0) return '只有档案没有流水，走「期初建账」或盘点单'
  if (r.ledger < 0) return '流水结存为负，补齐历史入库单'
  if (r.diff > 0) return `档案比流水多 ${Math.abs(r.diff)}，盘点单调减`
  if (r.diff < 0) return `档案比流水少 ${Math.abs(r.diff)}，盘点单调增`
  return ''
}

/** 返回所有有问题的物料（差额不为 0，或有缺单据/缺仓位流水） */
export function reconcileStock(materials: ReconMaterial[], txs: ReconTx[]): ReconRow[] {
  const rows = new Map<string, ReconRow>()
  for (const m of materials) {
    rows.set(m.id, {
      materialId: m.id,
      code: String(m.code ?? ''),
      name: String(m.name ?? ''),
      unit: String(m.unit ?? ''),
      stock: round(Number(m.stock ?? 0)),
      ledger: 0,
      diff: 0,
      txn: 0,
      noDoc: 0,
      missing: 0,
      advice: '',
    })
  }
  for (const tx of txs) {
    const row = tx.materialId ? rows.get(tx.materialId) : undefined
    if (!row) continue
    row.txn += 1
    if (tx.type === 'in' && !tx.docId) row.noDoc += 1
    const d = deltaOf(tx)
    if (d === null) {
      row.missing += 1
      continue
    }
    row.ledger = round(row.ledger + d)
  }
  const out: ReconRow[] = []
  for (const row of rows.values()) {
    row.diff = round(row.stock - row.ledger)
    if (row.diff === 0 && row.noDoc === 0 && row.missing === 0) continue
    row.advice = adviceOf(row)
    out.push(row)
  }
  return out.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.code.localeCompare(b.code))
}

export function reconSummary(rows: ReconRow[]) {
  return {
    count: rows.length,
    /** 差额绝对值合计（数量口径，混单位，只用于显示规模） */
    diffQty: round(rows.reduce((s, r) => s + Math.abs(r.diff), 0)),
    noDoc: rows.reduce((s, r) => s + r.noDoc, 0),
    missing: rows.reduce((s, r) => s + r.missing, 0),
    negative: rows.filter((r) => r.ledger < 0).length,
  }
}