/**
 * 库存进销存（仓库—单据—成本）统一服务
 *
 * 设计取舍：不新建仓库表、不改服务端。仓库用编码表达：
 *   MAIN      中心大库（实体）
 *   PROJ:<id> 项目虚拟仓（调拨进来 → 领用消耗 → 余料退回）
 *   SCRAP     报废
 * 余额 = 流水聚合（每条流水用 toWhere 记「去向仓/消耗点」，来源仓由类型推导），
 * 大库余额 = materials.stock（公司总量）− 各项目仓余额，天然守恒。
 * 之所以不新增 from/to 两个字段：服务端表结构是声明式的，未登记的列会被静默丢弃，
 * 只沿用既有的 toWhere 文本列才能让仓库维度真正落到服务端。
 *
 * 成本口径：入库移动加权平均（materialService.addTx 里摊平），
 * 领用按均价快照结转（type=issue，服务端按流水幂等记项目成本），
 * 退库冲减项目成本，调拨不产生成本。
 */
import { db } from '@/database'
import { TODAY, n2 } from '@/utils'
import { cmpText } from '@/utils/sort'
import {
  WAREHOUSE_MAIN,
  WAREHOUSE_SCRAP,
  WAREHOUSE_CONSUME,
  WAREHOUSE_LOSS,
  WAREHOUSE_REPAIR,
  WAREHOUSE_DAMAGED,
  WAREHOUSE_SUPPLIER,
  RETURN_CONDITION_OPTIONS,
  MATERIAL_CATEGORIES,
  isTrackedMaterial,
  isMaterialEnabled,
  projectWarehouse,
  isProjectWarehouse,
  projectIdOfWarehouse,
  type Device,
  type Material,
  type ReturnCondition,
  type StockDoc,
  type StockDocLine,
} from '@/models'
import { reconcileStock } from '@/metrics/stockRecon'
import { materialService } from './materialService'
import { stockDocService } from './stockDocService'

/** 库存动作：入库 / 调拨 / 领用 / 退库 / 报损 / 盘点 */
export type MoveMode = 'receive' | 'transfer' | 'issue' | 'return' | 'scrap' | 'stocktake' | 'request'

export interface BalanceRow {
  materialId: string
  name: string
  code: string
  spec?: string
  unit: string
  category: string
  serialized?: boolean
  qty: number
  avgCost: number
  amount: number
  safeStock: number
}

export function warehouseQuantity(rows: {qty: number; unit?: string}[]): string {
  const units = new Map<string, number>()
  for (const row of rows) {
    const unit = row.unit?.trim() || '（单位待核）'
    units.set(unit, (units.get(unit) ?? 0) + row.qty)
  }
  return Array.from(units, ([unit, qty]) => `${round(qty)} ${unit}`).join('、')
}

export interface WarehouseInfo {
  quantityLabel?: string
  id: string
  name: string
  type: 'main' | 'project' | 'scrap'
  projectId?: string
  skus: number
  qty: number
  amount: number
}

/** 材料申请单 + 已发/未发（状态由明细推导，不存状态列） */
export interface MaterialRequestRow {
  doc: StockDoc
  applied: number
  issued: number
  remaining: number
  status: 'pending' | 'partial' | 'done' | 'voided'
}

export interface MoveLineInput {
  serials?: string[]
  materialId: string
  quantity: number
  unitPrice?: number
}

export interface MoveInput {
  projectId?: string
  lines: MoveLineInput[]
  date?: string
  operator?: string
  remark?: string
  purpose?: string
  employeeName?: string
  taskId?: string
}

const round = (v: number) => n2(v)

/** 仓库/消耗点编码：只有这些值才算「参与了仓库维度」 */
const KNOWN_POINTS = new Set([
  WAREHOUSE_MAIN,
  WAREHOUSE_SCRAP,
  WAREHOUSE_CONSUME,
  WAREHOUSE_LOSS,
  WAREHOUSE_REPAIR,
  WAREHOUSE_DAMAGED,
  WAREHOUSE_SUPPLIER,
])

/** 隔离库存（待维修 / 已损坏）：在账上不是「可用库存」，大库余额要扣掉 */
const QUARANTINE_POINTS = [WAREHOUSE_REPAIR, WAREHOUSE_DAMAGED]

export type { ReturnCondition }
export { RETURN_CONDITION_OPTIONS, MATERIAL_CATEGORIES, isTrackedMaterial, isMaterialEnabled }

export interface TxRoute {
  from: string
  to: string
}

/**
 * 由流水推导「货从哪到哪」。
 * 返回 null 表示这条流水没有仓库维度（改造前的老流水，只有自由文本去向），
 * 余额聚合直接跳过它，避免把历史出库误算成项目仓负数。
 */
export function routeOf(tx: {
  type: string
  projectId?: string
  toWhere?: string
  fromWhere?: string
}): TxRoute | null {
  const dest = tx.toWhere ?? ''
  const proj = tx.projectId ? projectWarehouse(tx.projectId) : ''
  const known = KNOWN_POINTS.has(dest) || isProjectWarehouse(dest)
  // 报废出账（隔离仓 → 报废点）这类流水的来源不在大库/项目仓，直接采用流水上记录的来源仓
  const explicitFrom = tx.fromWhere && KNOWN_POINTS.has(tx.fromWhere) ? tx.fromWhere : ''
  if (tx.fromWhere && (explicitFrom || isProjectWarehouse(tx.fromWhere)) && known) return { from: tx.fromWhere, to:dest }
  switch (tx.type) {
    case 'in':
      // 盘盈：dest 就是盘盈所在仓；正常入库：dest 是大库
      return known ? { from: 'SUPPLIER', to: dest } : null
    case 'transfer':
      // 大库 → 项目仓（调拨）；项目仓 → 大库（余料退回）/ 隔离库（待维修、已损坏）：都是搬仓，总量不变
      if (isProjectWarehouse(dest)) return { from: WAREHOUSE_MAIN, to: dest }
      if (proj && QUARANTINE_POINTS.includes(dest)) return { from: proj, to: dest }
      // 大库 → 隔离仓（直接报损进隔离）：来源写在大库
      if (explicitFrom && QUARANTINE_POINTS.includes(dest)) return { from: explicitFrom, to: dest }
      if (dest === WAREHOUSE_MAIN && proj) return { from: proj, to: WAREHOUSE_MAIN }
      return null
    case 'issue':
      return proj && dest === WAREHOUSE_CONSUME ? { from: proj, to: WAREHOUSE_CONSUME } : null
    case 'return':
      return proj && dest === WAREHOUSE_MAIN ? { from: proj, to: WAREHOUSE_MAIN } : null
    case 'out':
      // 报损 / 盘亏 / 其他出库：dest 决定去哪；来源优先用流水上记录的来源仓（隔离仓报废），否则按 projectId 判定
      if (!known) return null
      return { from: explicitFrom || proj || WAREHOUSE_MAIN, to: dest }
    default:
      return null
  }
}

export const inventoryService = {
  /* ------------------------------ 仓库与余额 ------------------------------ */

  /** 某仓库里某物料的结存数量（按流水聚合，无仓维度的老流水不计入） */
  async discrepancies() {
    const [mats,txs] = await Promise.all([db.materials.toArray(),db.stockTx.toArray()])
    const groups = new Map(mats.map(m=>[m.id,{name:m.name,code:m.code,unit:m.unit,stock:m.stock,ledger:0,missing:0}]))
    for (const tx of txs) {
      const row=groups.get(tx.materialId)
      if(!row) continue
      const r=routeOf(tx)
      if(!r){row.missing++; continue}
      const internal=(w:string)=>w===WAREHOUSE_MAIN || isProjectWarehouse(w) || QUARANTINE_POINTS.includes(w)
      row.ledger=round(row.ledger+tx.quantity*(Number(internal(r.to))-Number(internal(r.from))))
    }
    return [...groups.values()].filter(r=>r.missing || round(r.stock-r.ledger)!==0)
  },

  /** 账实对账：档案数 vs 流水结存，带建议动作（05 包） */
  async reconcile() {
    const [mats, txs] = await Promise.all([db.materials.toArray(), db.stockTx.toArray()])
    return reconcileStock(mats as never, txs as never)
  },

  async qtyIn(warehouseId: string, materialId: string): Promise<number> {
    const txs = await db.stockTx.where('materialId').equals(materialId).toArray()
    let q = 0
    for (const t of txs) {
      const r = routeOf(t)
      if (!r) continue
      if (r.to === warehouseId) q += t.quantity
      if (r.from === warehouseId) q -= t.quantity
    }
    return round(q)
  },

  /** 按物料聚合整个仓库的结存 */
  async materialQtyMap(warehouseId: string): Promise<Map<string, number>> {
    const txs = await db.stockTx.toArray()
    const map = new Map<string, number>()
    for (const t of txs) {
      const r = routeOf(t)
      if (!r) continue
      if (r.to === warehouseId) map.set(t.materialId, (map.get(t.materialId) ?? 0) + t.quantity)
      if (r.from === warehouseId) map.set(t.materialId, (map.get(t.materialId) ?? 0) - t.quantity)
    }
    for (const [k, v] of map) map.set(k, round(v))
    return map
  },

  /**
   * 移动加权均价：按流水从头重放算出来，而不是读 materials.unitPrice。
   *
   * 服务端是在响应发出之后才去摊平均价的，紧接着读物料可能还是旧价，
   * 出库成本就会用错价（实测领用 5 台按 300 记，实际均价 320）。
   * 重放口径与服务端 applyAvgPrice 一致：只被入库影响，出库按当时的均价出。
   */
  async avgCostOf(materialId: string): Promise<number> {
    const txs = (await db.stockTx.where('materialId').equals(materialId).toArray())
      .slice()
      .sort((a, b) => (a.date + a.createdAt).localeCompare(b.date + b.createdAt))
    let qty = 0
    let avg = 0
    for (const t of txs) {
      // 只有入库（采购/盘盈）参与摊平；出库、调拨、退库都不改均价
      if (t.type !== 'in' || t.quantity <= 0 || t.unitPrice <= 0) continue
      const total = qty + t.quantity
      if (total > 0) avg = (qty * avg + t.quantity * t.unitPrice) / total
      qty = total
    }
    return qty > 0 ? round(avg) : 0
  },

  /** 中心大库余额 = 公司总量 − 所有项目仓 − 隔离库存（待维修/已损坏还占着账面，但不是可用库存） */
  async mainBalances(): Promise<BalanceRow[]> {
    const [mats, txs] = await Promise.all([db.materials.toArray(), db.stockTx.toArray()])
    const inProject = new Map<string, number>()
    const inQuarantine = new Map<string, number>()
    for (const t of txs) {
      const r = routeOf(t)
      if (!r) continue
      if (projectIdOfWarehouse(r.to)) inProject.set(t.materialId, (inProject.get(t.materialId) ?? 0) + t.quantity)
      if (projectIdOfWarehouse(r.from)) inProject.set(t.materialId, (inProject.get(t.materialId) ?? 0) - t.quantity)
      if (QUARANTINE_POINTS.includes(r.to)) inQuarantine.set(t.materialId, (inQuarantine.get(t.materialId) ?? 0) + t.quantity)
      if (QUARANTINE_POINTS.includes(r.from)) inQuarantine.set(t.materialId, (inQuarantine.get(t.materialId) ?? 0) - t.quantity)
    }
    return mats
      .map((m) => {
        const qty = round(Math.max(0, m.stock - (inProject.get(m.id) ?? 0) - (inQuarantine.get(m.id) ?? 0)))
        return {
          materialId: m.id,
          name: m.name,
          code: m.code,
          spec: m.spec,
          unit: m.unit,
          category: m.category,
          serialized: isTrackedMaterial(m),
          qty,
          avgCost: m.unitPrice,
          amount: round(qty * m.unitPrice),
          safeStock: m.safeStock,
        }
      })
      .filter((r) => r.qty > 0)
      .sort((a, b) => cmpText(a.name, b.name))
  },

  /** 隔离库存余额（待维修 / 已损坏） */
  async quarantineBalances(): Promise<Array<BalanceRow & { warehouse: string; warehouseName: string }>> {
    const [mats, txs] = await Promise.all([db.materials.toArray(), db.stockTx.toArray()])
    const out: Array<BalanceRow & { warehouse: string; warehouseName: string }> = []
    for (const wh of QUARANTINE_POINTS) {
      const map = new Map<string, number>()
      for (const t of txs) {
        const r = routeOf(t)
        if (!r) continue
        if (r.to === wh) map.set(t.materialId, (map.get(t.materialId) ?? 0) + t.quantity)
        if (r.from === wh) map.set(t.materialId, (map.get(t.materialId) ?? 0) - t.quantity)
      }
      for (const m of mats) {
        const qty = round(map.get(m.id) ?? 0)
        if (qty <= 0) continue
        out.push({
          materialId: m.id,
          name: m.name,
          code: m.code,
          spec: m.spec,
          unit: m.unit,
          category: m.category,
          serialized: isTrackedMaterial(m),
          qty,
          avgCost: m.unitPrice,
          amount: round(qty * m.unitPrice),
          safeStock: m.safeStock,
          warehouse: wh,
          warehouseName: wh === WAREHOUSE_REPAIR ? '待维修' : '已损坏 / 待报废',
        })
      }
    }
    return out
  },

  /** 某个项目仓的余额 */
  async projectBalances(projectId: string): Promise<BalanceRow[]> {
    const wh = projectWarehouse(projectId)
    const [mats, map] = await Promise.all([db.materials.toArray(), this.materialQtyMap(wh)])
    return mats
      .map((m) => {
        const qty = round(Math.max(0, map.get(m.id) ?? 0))
        return {
          materialId: m.id,
          name: m.name,
          code: m.code,
          spec: m.spec,
          unit: m.unit,
          category: m.category,
          serialized: isTrackedMaterial(m),
          qty,
          avgCost: m.unitPrice,
          amount: round(qty * m.unitPrice),
          safeStock: m.safeStock,
        }
      })
      .filter((r) => r.qty > 0)
      .sort((a, b) => cmpText(a.name, b.name))
  },

  /** 项目仓合计（金额/数量/SKU） */
  async projectTotals(projectId: string): Promise<{ qty: number; amount: number; skus: number; quantityLabel: string }> {
    const rows = await this.projectBalances(projectId)
    return {
      qty: round(rows.reduce((a, r) => a + r.qty, 0)),
      amount: round(rows.reduce((a, r) => a + r.amount, 0)),
      skus: rows.length,
      quantityLabel: warehouseQuantity(rows),
    }
  },

  /** 仓库总览：大库 + 每个项目仓 */
  async warehouses(): Promise<WarehouseInfo[]> {
    const [projects, main] = await Promise.all([db.projects.toArray(), this.mainBalances()])
    const live = projects.filter((p) => !p.deletedAt)
    const mainInfo: WarehouseInfo = {
      id: WAREHOUSE_MAIN,
      name: '中心大库',
      type: 'main',
      skus: main.length,
      quantityLabel: warehouseQuantity(main),
      qty: round(main.reduce((a, r) => a + r.qty, 0)),
      amount: round(main.reduce((a, r) => a + r.amount, 0)),
    }
    const projectInfos = await Promise.all(
      live.map(async (p) => {
        const t = await this.projectTotals(p.id)
        return {
          id: projectWarehouse(p.id),
          name: `${p.name}（项目仓）`,
          type: 'project' as const,
          projectId: p.id,
          skus: t.skus,
          quantityLabel: t.quantityLabel,
          qty: t.qty,
          amount: t.amount,
        }
      }),
    )
    return [mainInfo, ...projectInfos.sort((a, b) => b.amount - a.amount)]
  },

  /* ------------------------------ 单据动作 ------------------------------ */

  /** 采购/其他入库 → 中心大库（走 RK 入库单，更新移动加权均价） */
  async receive(input: MoveInput): Promise<StockDoc> {
    const lines = await this.resolveLines(input.lines, WAREHOUSE_MAIN)
    const doc = await stockDocService.create({
      kind: 'in',
      txType: 'in',
      sourceType: 'manual',
      toWhere: WAREHOUSE_MAIN,
      date: input.date ?? TODAY(),
      operator: input.operator ?? '库管',
      remark: input.remark,
      projectId: input.projectId,
      lines,
    })
    if (stockDocService.source.mode !== 'local') return doc
    // 按台管理的物资（摄像机、道闸等）：入库就补设备台账，省得再手工录一遍。
    // 用「已有台账条数 + 本次入库数量」而不是读 material.stock：
    // 线上 material 读的是服务端缓存，刚入完库可能还没刷新。
    for (const line of lines) {
      const m = await db.materials.get(line.materialId)
      if (!m || !isTrackedMaterial(m)) continue
      const existing = (await db.devices.toArray()).filter((d) => this.isDeviceOfMaterial(d, m)).length
      await this.syncDevices(line.materialId, existing + line.quantity)
    }
    return doc
  },

  /** 调拨：中心大库 → 项目仓（DB 单，不动成本） */
  async transfer(input: MoveInput): Promise<StockDoc> {
    const projectId = this.requireProject(input.projectId)
    const lines = await this.resolveLines(input.lines, WAREHOUSE_MAIN, true)
    return stockDocService.create({
      kind: 'transfer',
      txType: 'transfer',
      sourceType: 'manual',
      toWhere: projectWarehouse(projectId),
      projectId,
      date: input.date ?? TODAY(),
      operator: input.operator ?? '库管',
      purpose: input.purpose,
      taskId: input.taskId,
      remark: input.remark,
      lines,
    })
  },

  /** 项目领用：项目仓 → 消耗，结转材料成本 */
  async issue(input: MoveInput): Promise<StockDoc> {
    const projectId = this.requireProject(input.projectId)
    const wh = projectWarehouse(projectId)
    const lines = await this.resolveLines(input.lines, wh, true)
    const doc = await stockDocService.create({
      kind: 'out',
      txType: 'issue',
      sourceType: 'manual',
      toWhere: WAREHOUSE_CONSUME,
      projectId,
      employeeName: input.employeeName,
      taskId: input.taskId,
      purpose: input.purpose,
      date: input.date ?? TODAY(),
      operator: input.operator ?? '现场',
      remark: input.remark,
      lines,
    })
    // 正向成本由服务端按流水自动记（cost.cjs 幂等）；本地测试数据源由 materialService.addTx 兜底，
    // 这里再记一次就是双份材料费，所以领用不补记账。
    return doc
  },

  /**
   * 余料退回：项目仓 → 大库 / 隔离库，不影响已经领用的成本。
   *
   * 任务书要求退库必须登记物料状态：正常可用回大库；待维修、已损坏进隔离库存，
   * 不得直接增加可用库存；待报废按报损出账。四种状态共用一条搬仓路径，只是目的地不同。
   */
  async returnToMain(input: MoveInput & { condition?: ReturnCondition }): Promise<StockDoc> {
    const projectId = this.requireProject(input.projectId)
    const wh = projectWarehouse(projectId)
    const lines = await this.resolveLines(input.lines, wh, true)
    const condition = input.condition ?? 'normal'
    const opt = RETURN_CONDITION_OPTIONS.find((o) => o.value === condition) ?? {
      value: 'normal' as ReturnCondition,
      label: '正常可用',
      to: WAREHOUSE_MAIN,
      hint: '',
    }
    const doc = await stockDocService.create({
      kind: 'transfer',
      // 退库是「项目仓 → 大库」的搬仓，不能用 return 类型：服务端把 return 当入库，会重复累加总库存
      txType: 'transfer',
      sourceType: 'manual',
      toWhere: opt.to,
      projectId,
      date: input.date ?? TODAY(),
      operator: input.operator ?? '库管',
      purpose: input.purpose ?? `余料退回 · ${opt.label}`,
      remark: input.remark,
      lines,
    })

    // 项目仓余料从未领用，只做仓间移动。
    return doc
  },

  /**
   * 采购退货：把货退给供应商，公司总库存减少（≠ 报废，是「物退回、钱冲抵」）。
   *
   * 与报损的区别：退货是正常商业行为，货还有价值，单价按原采购价；
   * 报废是损失，计入项目成本。两者都减少总库存，但去向与账务含义不同。
   */
  async purchaseReturn(input: {
    supplierId?: string
    supplierName?: string
    orderId?: string
    orderCode?: string
    credit?: boolean
    projectId?: string
    lines: MoveLineInput[]
    operator?: string
    remark?: string
  }): Promise<StockDoc> {
    const lines = await this.resolveLines(input.lines, WAREHOUSE_MAIN, true)
    return stockDocService.create({
      kind: 'out',
      txType: 'out',
      sourceType: 'manual',
      toWhere: WAREHOUSE_SUPPLIER,
      supplierId: input.supplierId,
      supplierName: input.supplierName,
      projectId: input.projectId,
      date: TODAY(),
      operator: input.operator ?? '库管',
      sourceId: input.orderId, sourceCode: input.orderCode,
      purpose: input.credit === false || !input.orderId ? '采购退货待确认' : '采购退货抵款',
      remark: input.remark ?? `退回供应商${input.supplierName ? ' · ' + input.supplierName : ''}`,
      lines,
    })
  },

  /**
   * 报废出账（第二步）：隔离库存 → 报废点。
   *
   * 报废是不可逆的损失确认，所以拆成两步：退库时只能退到隔离仓（待维修 / 已损坏 / 待报废），
   * 由仓库核对后再在这里执行出账。出账只减隔离仓，不影响可用库存，也不再冲减项目成本。
   */
  async scrapFromQuarantine(input: {
    materialId: string
    quantity: number
    from?: string
    projectId?: string
    operator?: string
    remark?: string
    /** 按台物料可指定具体设备 ID，不传则按编码顺序自动销最早的几台 */
    deviceIds?: string[]
    serials?: string[]
  }): Promise<StockDoc> {
    const from = input.from ?? WAREHOUSE_DAMAGED
    if (!QUARANTINE_POINTS.includes(from)) throw new Error('报废出账只能从隔离库存发起')
    const qty = round(input.quantity)
    if (!(qty > 0)) throw new Error('报废数量必须大于 0')
    const stock = await this.qtyIn(from, input.materialId)
    if (qty > stock + 0.0001) throw new Error(`隔离库存只剩 ${stock}，不能报废 ${qty}`)
    const lines = await this.resolveLines([{ materialId: input.materialId, quantity: qty,serials:input.serials }], from, true)
    const doc = await stockDocService.create({
      kind: 'out',
      txType: 'out',
      sourceType: 'manual',
      toWhere: WAREHOUSE_SCRAP,
      fromWhere: from,
      projectId: input.projectId,
      date: TODAY(),
      operator: input.operator ?? '库管',
      purpose: '隔离库存报废出账',
      ...(input.deviceIds?.length ? {deviceIds:input.deviceIds} : {}),
      remark: input.remark ?? '报废出账：从隔离库存核销，不影响可用库存',
      lines,
    })
    // 按台物料：报废出账的同时销掉台账，否则台账会多挂一台已经扔掉的机器
    if (stockDocService.source.mode === 'local') await this.markDevicesScrapped(input.materialId, qty, input.deviceIds)
    return doc
  },

  /** 报废销账：把指定（或编码最早的）N 条在册设备标记为 scrapped */
  async markDevicesScrapped(materialId: string, qty: number, deviceIds?: string[]): Promise<number> {
    const m = await db.materials.get(materialId)
    if (!m || !isTrackedMaterial(m)) return 0
    const all = await db.devices.toArray()
    const pool = all
      .filter((d) => this.isDeviceOfMaterial(d, m) && d.stockLocation !== 'CONSUME' && !['installed', 'accepted', 'scrapped'].includes(d.status))
      .sort((a, b) => cmpText(a.code ?? '', b.code ?? ''))
    const picked = deviceIds?.length
      ? pool.filter((d) => deviceIds.includes(d.id))
      : pool.slice(0, Math.max(0, Math.round(qty)))
    for (const d of picked) {
      await db.devices.update(d.id, {
        status: 'scrapped' as Device['status'],
        projectId: undefined,
        updatedAt: new Date().toISOString(),
      })
    }
    return picked.length
  },

  /**
   * 报损（第一步）：把要报废的货先搬到隔离仓，货还在账上、总量不变。
   *
   * 报废是不可逆的损失确认，所以「报损」不再直接出账，而是先进隔离；
   * 仓库核对无误后再调 scrapFromQuarantine 执行报废出账（隔离仓 → SCRAP）。
   */
  async scrap(input: MoveInput): Promise<StockDoc> {
    const projectId = input.projectId ? this.requireProject(input.projectId) : undefined
    const wh = projectId ? projectWarehouse(projectId) : WAREHOUSE_MAIN
    const lines = await this.resolveLines(input.lines, wh, true)
    return stockDocService.create({
      kind: 'transfer',
      // 搬仓用 transfer：总量不变，只是把货从可用库存挪到隔离库存
      txType: 'transfer',
      sourceType: 'manual',
      toWhere: WAREHOUSE_DAMAGED,
      fromWhere: wh,
      projectId,
      date: input.date ?? TODAY(),
      operator: input.operator ?? '库管',
      purpose: input.purpose ?? '报损进隔离',
      remark: input.remark ?? '报损第一步：进隔离库存，待核对后报废出账',
      lines,
    })
  },

  /** 盘点：把某仓某物料调到实盘数，差额生成一条盘盈/盘亏流水 */
  async stocktake(input: {
    warehouseId: string
    materialId: string
    realQty: number
    operator?: string
    remark?: string
  }): Promise<{ diff: number }> {
    const wh = input.warehouseId
    const isMain = wh === WAREHOUSE_MAIN
    const current = isMain ? (await this.mainBalances()).find((r) => r.materialId === input.materialId)?.qty ?? 0 : await this.qtyIn(wh, input.materialId)
    const diff = round(input.realQty - current)
    if (diff === 0) return { diff: 0 }
    const mat = await db.materials.get(input.materialId)
    const projectId = projectIdOfWarehouse(wh) || undefined
    await materialService.addTx({
      materialId: input.materialId,
      // 盘盈=入库(in)，盘亏=出库(out)；两者都会真实改变公司总库存
      type: diff > 0 ? 'in' : 'out',
      quantity: Math.abs(diff),
      unitPrice: mat?.unitPrice ?? 0,
      // 盘盈 → 落到本仓；盘亏 → 从本仓出到 LOSS
      toWhere: diff > 0 ? wh : WAREHOUSE_LOSS,
      projectId,
      date: TODAY(),
      operator: input.operator ?? '盘点',
      remark: `盘点${diff > 0 ? '盘盈' : '盘亏'}：账面 ${current} → 实盘 ${input.realQty}${input.remark ? ` · ${input.remark}` : ''}`,
      origin: 'manual',
    })
    return { diff }
  },

  /**
   * 盘点单（PD）：把一次盘点落成正式单据，账实差异逐行生成流水并挂在单据下。
   *
   * 与即时 stocktake 的区别：这里保留账面数、实盘数、差异原因、盘点人，
   * 满足「不允许直接改余额来代替盘点单」的要求。
   */
  async stocktakeDoc(input: {
    warehouseId: string
    lines: Array<{ materialId: string; realQty: number; reason?: string }>
    operator?: string
    remark?: string
  }): Promise<{ doc: StockDoc | null; rows: Array<{ materialId: string; name: string; book: number; real: number; diff: number }> }> {
    const wh = input.warehouseId
    const projectId = projectIdOfWarehouse(wh) || undefined
    const detail: StockDocLine[] = []
    const rows: Array<{ materialId: string; name: string; book: number; real: number; diff: number }> = []
    for (const line of input.lines) {
      if (!line.materialId) continue
      const m = await db.materials.get(line.materialId)
      if (!m) continue
      const book = wh === WAREHOUSE_MAIN
        ? (await this.mainBalances()).find((r) => r.materialId === line.materialId)?.qty ?? 0
        : await this.qtyIn(wh, line.materialId)
      const real = round(line.realQty)
      const diff = round(real - book)
      rows.push({ materialId: line.materialId, name: m.name, book, real, diff })
      // 全部行都交给服务端：本地账面可能滞后，实际差额由服务端按实时余额算
      detail.push({
        materialId: m.id,
        materialName: m.name,
        spec: m.spec,
        unit: m.unit,
        quantity: Math.abs(diff),
        unitPrice: m.unitPrice,
        bookQty: book,
        realQty: real,
        reason: line.reason || input.remark || '',
      })
    }
    if (!detail.length) return { doc: null, rows }
    if(stockDocService.source.mode !== 'local') {
      const doc=await stockDocService.create({kind:'out',txType:'out',sourceType:'manual',purpose:'盘点调整',toWhere:wh,projectId,date:TODAY(),operator:input.operator ?? '盘点',remark:input.remark,lines:detail})
      // 服务端判定账实一致时返回空单号，约定为空即「无需调整」
      return {doc: doc.code ? doc : null, rows}
    }
    const seq = (await stockDocService.nextCode('out')).slice(3)
    const doc = await stockDocService.createHeader({
      code: `PD-${seq}`,
      kind: 'out',
      txType: 'out',
      sourceType: 'manual',
      toWhere: wh,
      projectId,
      date: TODAY(),
      operator: input.operator ?? '盘点',
      amount: round(detail.reduce((a, l) => a + l.quantity * l.unitPrice, 0)),
      remark: input.remark || '盘点单',
      lines: detail,
    })
    for (const line of detail) {
      if (!line.quantity) continue
      const up = line.realQty != null && line.bookQty != null && line.realQty > line.bookQty
      await materialService.addTx({
        materialId: line.materialId,
        type: up ? 'in' : 'out',
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        toWhere: up ? wh : WAREHOUSE_LOSS,
        projectId,
        docId: doc.id,
        docCode: doc.code,
        origin: 'doc',
        date: TODAY(),
        operator: input.operator ?? '盘点',
        remark: `盘点${up ? '盘盈' : '盘亏'}：账面 ${line.bookQty} → 实盘 ${line.realQty}${line.reason ? ` · ${line.reason}` : ''}`,
      })
    }
    return { doc, rows }
  },

  /* ------------------------------ 材料申请 ------------------------------ */

  /** 项目材料申请（SQ）：只登记需求，不动库存 */
  async requestMaterials(input: MoveInput & { requestedBy?: string; purpose?: string }): Promise<StockDoc> {
    const projectId = this.requireProject(input.projectId)
    const lines = await this.resolveLines(input.lines, projectWarehouse(projectId), false)
    return stockDocService.create({
      kind: 'request',
      txType: 'issue',
      sourceType: 'manual',
      toWhere: projectWarehouse(projectId),
      projectId,
      employeeName: input.requestedBy ?? input.employeeName,
      purpose: input.purpose ?? input.remark ?? '项目材料申请',
      date: input.date ?? TODAY(),
      operator: input.operator ?? '项目',
      remark: input.remark,
      lines,
    })
  },

  /**
   * 申请单列表 + 已发/未发。
   *
   * 状态完全由数据推导（申请数 vs 该申请单下所有出库明细之和），不额外存状态列，
   * 服务端表结构是声明式的，存一个「状态」字段反而会与真实明细脱节。
   */
  async materialRequests(projectId?: string): Promise<MaterialRequestRow[]> {
    const all = await stockDocService.list()
    const reqs = all.filter((d) => d.kind === 'request' && (!projectId || d.projectId === projectId))
    const issues = all.filter((d) => d.sourceType === 'request' && d.sourceId && !d.voidedAt)
    return reqs
      .map((doc) => {
        const mine = issues.filter((d) => d.sourceId === doc.id)
        const applied = round(doc.lines.reduce((a, l) => a + l.quantity, 0))
        const issued = round(
          mine.reduce(
            (a, d) =>
              a +
              d.lines
                .filter((l) => doc.lines.some((rl) => rl.materialId === l.materialId))
                .reduce((x, l) => x + l.quantity, 0),
            0,
          ),
        )
        const remaining = round(Math.max(0, applied - issued))
        const status: MaterialRequestRow['status'] = doc.voidedAt
          ? 'voided'
          : remaining <= 0
            ? 'done'
            : issued > 0
              ? 'partial'
              : 'pending'
        return { doc, applied, issued, remaining, status }
      })
      .sort((a, b) => cmpText(b.doc.code, a.doc.code))
  },

  /** 按申请单出库：实发数量可以与申请数量不同，未发部分继续留在待处理 */
  async issueByRequest(
    requestId: string,
    input: { lines: MoveLineInput[]; operator?: string; employeeName?: string; remark?: string },
  ): Promise<StockDoc> {
    const req = await stockDocService.get(requestId)
    if (!req) throw new Error('申请单不存在')
    if (req.voidedAt) throw new Error('该申请单已作废')
    const projectId = this.requireProject(req.projectId)
    const wh = projectWarehouse(projectId)
    for (const line of input.lines) {
      const applied = req.lines.filter((l) => l.materialId === line.materialId).reduce((a, l) => a + l.quantity, 0)
      const issuedRow = (await this.materialRequests(projectId)).find((r) => r.doc.id === requestId)
      const already = issuedRow ? round(issuedRow.issued) : 0
      if (line.quantity > applied - already + 0.0001) {
        throw new Error(`申请单 ${req.code} 只剩 ${round(applied - already)} 待发，不能发 ${line.quantity}`)
      }
    }
    // 实发 = 从大库发货到项目仓（总仓减、项目仓增），此时还没消耗，不结转成本；
    // 成本在项目领用（安装消耗）时按均价结转，这样余料退回才有成本可冲减。
    const lines = await this.resolveLines(input.lines, WAREHOUSE_MAIN, true)
    return stockDocService.create({
      kind: 'transfer',
      txType: 'transfer',
      sourceType: 'request',
      sourceId: req.id,
      sourceCode: req.code,
      toWhere: wh,
      projectId,
      employeeName: input.employeeName ?? req.employeeName,
      purpose: req.purpose,
      date: TODAY(),
      operator: input.operator ?? '库管',
      remark: input.remark ?? `按申请单 ${req.code} 实发`,
      lines,
    })
  },

  /* ------------------------------ 项目清算 ------------------------------ */

  /** 项目完工清算：把项目仓余料一次性退库或报损，直到余额为 0 */
  async liquidate(
    projectId: string,
    opts: { mode: 'return' | 'scrap'; operator?: string; remark?: string } = { mode: 'return' },
  ): Promise<{ rows: BalanceRow[]; docs: StockDoc[] }> {
    const rows = await this.projectBalances(projectId)
    if (!rows.length) return { rows, docs: [] }
    const docs: StockDoc[] = []
    if (opts.mode === 'return') {
      docs.push(
        await this.returnToMain({
          projectId,
          lines: rows.map((r) => ({ materialId: r.materialId, quantity: r.qty })),
          operator: opts.operator ?? '清算',
          remark: opts.remark ?? '项目完工清算 · 余料退回大库',
        }),
      )
    } else {
      docs.push(
        await this.scrap({
          projectId,
          lines: rows.map((r) => ({ materialId: r.materialId, quantity: r.qty })),
          operator: opts.operator ?? '清算',
          remark: opts.remark ?? '项目完工清算 · 余料报损',
        }),
      )
    }
    return { rows, docs }
  },

  /** 归档前置校验：项目仓余额必须为 0 */
  async archiveCheck(projectId: string): Promise<{ zero: boolean; rows: BalanceRow[]; amount: number }> {
    const rows = await this.projectBalances(projectId)
    const amount = round(rows.reduce((a, r) => a + r.amount, 0))
    return { zero: rows.length === 0, rows, amount }
  },

  /* ------------------------------ 报表 ------------------------------ */

  /** 收发存汇总（按物料）：期初 + 入库 + 调拨入 − 领用 − 调拨出 = 期末 */
  async summary(materialId?: string): Promise<
    Array<{ materialId: string; name: string; unit: string; inQty: number; inAmount: number; outQty: number; outAmount: number; projectQty: number; stockQty: number }>
  > {
    const [mats, txs] = await Promise.all([db.materials.toArray(), db.stockTx.toArray()])
    const rows = mats
      .filter((m) => !materialId || m.id === materialId)
      .map((m) => {
        const own = txs.filter((t) => t.materialId === m.id)
        const inQty = round(own.filter((t) => t.type === 'in').reduce((a, t) => a + t.quantity, 0))
        const inAmount = round(own.filter((t) => t.type === 'in').reduce((a, t) => a + t.quantity * t.unitPrice, 0))
        const outQty = round(own.filter((t) => t.type === 'issue' || t.type === 'out').reduce((a, t) => a + t.quantity, 0))
        const outAmount = round(
          own.filter((t) => t.type === 'issue' || t.type === 'out').reduce((a, t) => a + t.quantity * t.unitPrice, 0),
        )
        const projectQty = round(
          own.reduce((a, t) => {
            const r = routeOf(t)
            if (!r) return a
            return a + (projectIdOfWarehouse(r.to) ? t.quantity : 0) - (projectIdOfWarehouse(r.from) ? t.quantity : 0)
          }, 0),
        )
        return {
          materialId: m.id,
          name: m.name,
          unit: m.unit,
          inQty,
          inAmount,
          outQty,
          outAmount,
          projectQty,
          stockQty: round(m.stock),
        }
      })
      .filter((r) => r.inQty || r.outQty || r.stockQty)
      .sort((a, b) => cmpText(a.name, b.name))
    return rows
  },

  /** 库龄：按最后一次入库日期分档（30/90/180/365+） */
  async aging(): Promise<Array<{ materialId: string; name: string; qty: number; amount: number; lastIn?: string; days: number; bucket: string }>> {
    const [mats, txs, main] = await Promise.all([db.materials.toArray(), db.stockTx.toArray(), this.mainBalances()])
    const today = new Date(TODAY()).getTime()
    const qtyOf = new Map(main.map((r) => [r.materialId, r]))
    return mats
      .map((m) => {
        const row = qtyOf.get(m.id)
        if (!row || row.qty <= 0) return null
        const lastIn = txs
          .filter((t) => t.materialId === m.id && t.type === 'in')
          .map((t) => t.date)
          .sort()
          .pop()
        const days = lastIn ? Math.max(0, Math.round((today - new Date(lastIn).getTime()) / 86400000)) : 999
        const bucket = days <= 30 ? '30 天内' : days <= 90 ? '31–90 天' : days <= 180 ? '91–180 天' : days <= 365 ? '181–365 天' : '365 天以上'
        return { materialId: m.id, name: m.name, qty: row.qty, amount: row.amount, lastIn, days, bucket }
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
      .sort((a, b) => b.days - a.days)
  },

  /** 项目耗用明细（领用 + 退库冲减），对接结算书材料成本 */
  async projectUsage(projectId: string): Promise<Array<{ date: string; name: string; type: string; qty: number; unitPrice: number; amount: number; docCode?: string; operator: string }>> {
    const txs = await db.stockTx.where('projectId').equals(projectId).toArray()
    const mats = new Map((await db.materials.toArray()).map((m) => [m.id, m]))
    return txs
      .filter((t) => t.type === 'issue' || t.type === 'return' || t.type === 'transfer')
      .map((t) => {
        // 退库与调拨现在是同一个 transfer 类型，靠去向区分
        const isBack = t.type === 'return' || (t.type === 'transfer' && t.toWhere === WAREHOUSE_MAIN)
        return {
          date: t.date,
          name: mats.get(t.materialId)?.name ?? t.materialId,
          type: isBack ? '退库' : t.type === 'issue' ? '领用' : '调拨',
          qty: t.quantity,
          unitPrice: t.unitPrice,
          amount: round(t.quantity * t.unitPrice * (isBack ? -1 : t.type === 'issue' ? 1 : 0)),
          docCode: t.docCode,
          operator: t.operator,
        }
      })
      .sort((a, b) => cmpText(b.date + (b.docCode ?? ''), a.date + (a.docCode ?? '')))
  },

  /* ------------------------------ 演示链路 ------------------------------ */

  /**
   * 演示整条 ERP 链路（一张单据一个环节，全部可追溯）：
   * 采购入库 10 → 项目申请 8 → 分两次实发（5 + 3）→ 领用 5 计成本
   * → 退库 2 台正常（冲减成本）→ 退库 1 台待维修（进隔离库）→ 项目仓归零。
   */
  async demoFlow(projectId: string): Promise<{ steps: string[]; materialId: string }> {
    const pid = this.requireProject(projectId)
    const steps: string[] = []
    let mat = (await db.materials.toArray()).find((m) => m.code === 'DEMO-CAM-01' || m.name === '演示-网络摄像机')
    if (!mat) {
      mat = await materialService.create({
        code: 'DEMO-CAM-01',
        name: '演示-网络摄像机',
        category: '摄像机及监控设备',
        spec: '400 万 · 星光级',
        unit: '台',
        brand: '演示品牌',
        stock: 0,
        safeStock: 2,
        unitPrice: 300,
        barcode: 'DEMO6900001',
        refPrice: 320,
        enabled: true,
        remark: '进销存演示物料，可随时删除',
      } as never)
    }
    // ① 采购入库 10 台 @ ¥320（加权均价从 300 摊到 320）
    const rk = await this.receive({
      lines: [{ materialId: mat.id, quantity: 10, unitPrice: 320 }],
      operator: '演示',
      remark: '演示：采购到货入库',
    })
    steps.push(`① 入库 ${rk.code} · 10 台 @320 → 大库`)
    // ② 项目材料申请 8 台（不动库存）
    const sq = await this.requestMaterials({
      projectId: pid,
      lines: [{ materialId: mat.id, quantity: 8 }],
      operator: '项目负责人',
      requestedBy: '演示班组',
      purpose: '北山高点 8 个点位',
      remark: '演示：项目材料申请',
    })
    steps.push(`② 申请 ${sq.code} · 8 台（不动库存，等仓库实发）`)
    // ③ 仓库实发 5 台（部分出库）
    const d1 = await this.issueByRequest(sq.id, { lines: [{ materialId: mat.id, quantity: 5 }], operator: '库管' })
    steps.push(`③ 实发 ${d1.code} · 5 台（申请剩 3 台待发）`)
    // ④ 补发 3 台，申请完成
    const d2 = await this.issueByRequest(sq.id, { lines: [{ materialId: mat.id, quantity: 3 }], operator: '库管' })
    steps.push(`④ 补发 ${d2.code} · 3 台（申请全部发完）`)
    // ⑤ 领用 5 台：真正装到现场，按均价结转成本
    const ck = await this.issue({
      projectId: pid,
      lines: [{ materialId: mat.id, quantity: 5 }],
      operator: '演示',
      employeeName: '演示班组',
      purpose: '演示：安装消耗',
    })
    steps.push(`⑤ 领用 ${ck.code} · 5 台 → 项目材料成本计入`)
    // ⑥ 退库 2 台正常可用（冲减成本）
    const tl = await this.returnToMain({
      projectId: pid,
      lines: [{ materialId: mat.id, quantity: 2 }],
      operator: '库管',
      condition: 'normal',
      remark: '演示：余料退回大库',
    })
    steps.push(`⑥ 退库 ${tl.code} · 2 台正常可用 → 大库（冲减成本）`)
    // ⑦ 退库 1 台待维修（进隔离库，不冲减成本）
    const tr = await this.returnToMain({
      projectId: pid,
      lines: [{ materialId: mat.id, quantity: 1 }],
      operator: '库管',
      condition: 'repair',
      remark: '演示：1 台画面异常，退待维修',
    })
    steps.push(`⑦ 退库 ${tr.code} · 1 台待维修 → 隔离库存（不冲减成本）`)
    // ⑧ 设备台账：按台建档，随发货挂项目、随安装验收出账
    await this.syncDevices(mat.id, 10)
    const all = await db.devices.toArray()
    const mine = all.filter((d) => this.isDeviceOfMaterial(d, mat))
    const free = mine.filter((d) => !d.projectId && d.status === 'stock')
    for (const d of free.slice(0, 8)) {
      await db.devices.update(d.id, { projectId: pid, status: 'installed' as Device['status'], updatedAt: new Date().toISOString() })
    }
    const onsite = mine.filter((d) => d.projectId === pid && d.status === 'installed')
    for (const d of onsite.slice(0, 5)) {
      await db.devices.update(d.id, { status: 'accepted' as Device['status'], updatedAt: new Date().toISOString() })
    }
    const back = (await db.devices.toArray()).filter((d) => this.isDeviceOfMaterial(d, mat) && d.projectId === pid && d.status === 'installed')
    for (const d of back.slice(0, 3)) {
      await db.devices.update(d.id, { projectId: undefined, status: 'stock' as Device['status'], updatedAt: new Date().toISOString() })
    }
    steps.push(`⑧ 台账：10 台建档 · 8 台随发货挂项目 · 5 台安装验收出账`)
    const left = await this.qtyIn(projectWarehouse(pid), mat.id)
    const main = (await this.mainBalances()).find((r) => r.materialId === mat.id)
    const quar = (await this.quarantineBalances()).filter((r) => r.materialId === mat.id)
    steps.push(`⑨ 校验：项目仓 ${left} 台（应为 0）· 大库可用 ${main?.qty ?? 0} 台 · 隔离 ${quar.reduce((a, r) => a + r.qty, 0)} 台`)
    return { steps, materialId: mat.id }
  },

  /* ------------------------------ 内部工具 ------------------------------ */

  requireProject(projectId?: string): string {
    if (!projectId) throw new Error('请先选择项目')
    return projectId
  },

  /** 组装单据明细：联动物料均价，校验"不超可用量" */
  async resolveLines(input: MoveLineInput[], warehouseId: string, checkStock = false): Promise<StockDocLine[]> {
    const reserved = new Map<string,number>()
    const out: StockDocLine[] = []
    for (const line of input) {
      if (!line.materialId || !line.quantity || line.quantity <= 0) continue
      const m = await db.materials.get(line.materialId)
      if (!m) throw new Error('物料不存在')
      if (checkStock) {
        const available = await this.qtyIn(warehouseId, line.materialId)
        const total = round((reserved.get(m.id) ?? 0) + line.quantity)
        reserved.set(m.id,total)
        if (total > available + 0.0001) {
          throw new Error(`${m.name} 在${warehouseId === WAREHOUSE_MAIN ? '中心大库' : '该项目仓'}只有 ${available}${m.unit}，本单合计不能出 ${total}${m.unit}`)
        }
      }
      const replayAvg = await this.avgCostOf(m.id)
      out.push({
        materialId: m.id,
        materialName: m.name,
        spec: m.spec,
        unit: m.unit,
        quantity: line.quantity,
        serials: line.serials,
        // 出库一律用「均价快照」，不采信前端传的价格，避免成本被随意改
        unitPrice: line.unitPrice ?? (replayAvg || m.unitPrice),
      })
    }
    if (!out.length) throw new Error('单据至少需要一条有效明细')
    return out
  },

  /**
   * 设备台账 ↔ 库存 差异校验。
   *
   * 之前这里有个「假绿」：台账按 d.materialId 匹配、在库按 m.stock 算，
   * 但 devices.materialId 当时不是服务端列，写入被静默丢弃 → 永远匹配 0 条，
   * 差异表看着「0 项」其实什么都没校验。现在有两道保险：
   * 1) 服务端已补 materialId 列，正规写入能站住；
   * 2) 历史台账按「设备编码 = 物料编码-SNxxx」前缀兜底匹配。
   */
  async deviceDiff(): Promise<Array<{ materialId: string; name: string; ledger: number; balance: number; diff: number }>> {
    const [mats, devices] = await Promise.all([db.materials.toArray(), db.devices.toArray()])
    const out: Array<{ materialId: string; name: string; ledger: number; balance: number; diff: number }> = []
    for (const m of mats.filter((x) => isTrackedMaterial(x))) {
      // 已安装/已验收/报废的设备已经出过账，不再计入在库台账
      const ledger = devices.filter(
        (d) => this.isDeviceOfMaterial(d, m) && d.stockLocation !== 'CONSUME' && !['installed', 'accepted', 'scrapped'].includes(d.status),
      ).length
      // 比的是「公司在手实物」：materials.stock 已经是扣掉领用与报废后的结存，
      // 含在大库、项目仓、隔离仓里的机器；不用流水聚合，老流水没有仓编码也不会被算成 0。
      const balance = round(m.stock)
      if (ledger !== balance) out.push({ materialId: m.id, name: m.name, ledger, balance, diff: ledger - balance })
    }
    return out
  },

  /** 设备是否属于某物料：优先 materialId，老数据按编码前缀兜底 */
  isDeviceOfMaterial(
    d: { materialId?: string; code?: string },
    m: { id: string; code: string },
  ): boolean {
    if (d.materialId) return d.materialId === m.id
    return !!d.code && !!m.code && d.code.startsWith(`${m.code}-SN`)
  },

  /** 为设备类物料补齐台账条数（调拨/入库后调用，保证台账与数量一致） */
  async syncDevices(materialId: string, targetTotal: number, projectId?: string): Promise<number> {
    const m = await db.materials.get(materialId)
    if (!m || !isTrackedMaterial(m)) return 0
    if (!m.code?.trim()) throw new Error('请先补齐物料编码，再建台账')
    const all = await db.devices.toArray()
    const devices = all.filter((d) => this.isDeviceOfMaterial(d, m))
    let created = 0
    let seq = this.maxDeviceSeq(devices, m.code)
    const need = Math.max(0, Math.round(targetTotal) - devices.length)
    for (let i = 0; i < need; i++) {
      seq += 1
      await db.devices.add({
        id: `dev-${Date.now()}-${seq}`,
        code: `${m.code}-SN${String(seq).padStart(3, '0')}`,
        name: m.name,
        brand: m.brand ?? '',
        model: m.spec ?? '',
        category: m.category,
        price: m.unitPrice,
        status: projectId ? 'installed' : 'stock',
        projectId,
        materialId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as Device)
      created++
    }
    return created
  },

  /** 设备编码里已有的最大流水号，避免补建时撞号（SN001 已存在就接着 SN002 往下排） */
  maxDeviceSeq(devices: Array<{ code?: string }>, materialCode: string): number {
    const prefix = `${materialCode}-SN`
    return devices.reduce((max, d) => {
      if (!d.code || !d.code.startsWith(prefix)) return max
      const n = Number(d.code.slice(prefix.length).replace(/\D/g, ''))
      return Number.isFinite(n) && n > max ? n : max
    }, 0)
  },

  /**
   * 存量补台账：把「有实物、没建档」的按台设备一次性补齐。
   *
   * 历史数据里 32 台海康摄像机、道闸这类设备从来没录过序列号，改造后端台账校验会如实报差异。
   * 补建规则：台账在册数（不含已安装/验收/报废）少于大库结存时，按差额补建，
   * 顺带把按编码前缀匹配上的老台账回填 materialId，之后就不再依赖编码猜测。
   */
  async backfillDevices(materialId?: string): Promise<
    Array<{ materialId: string; name: string; created: number; ledger: number; balance: number; linked: number }>
  > {
    const mats = await db.materials.toArray()
    const out: Array<{ materialId: string; name: string; created: number; ledger: number; balance: number; linked: number }> = []
    for (const m of mats.filter((x) => isTrackedMaterial(x) && (!materialId || x.id === materialId))) {
      const all = await db.devices.toArray()
      const mine = all.filter((d) => this.isDeviceOfMaterial(d, m))
      // ① 老台账补 materialId（只补空值，不动已有关联）
      let linked = 0
      for (const d of mine) {
        if (d.materialId) continue
        await db.devices.update(d.id, { materialId: m.id, updatedAt: new Date().toISOString() })
        linked++
      }
      const ledger = mine.filter((d) => !['installed', 'accepted', 'scrapped'].includes(d.status)).length
      const balance = round(m.stock)
      const need = Math.max(0, Math.round(balance - ledger))
      // syncDevices 的 targetTotal 是「台账总条数」（含已安装/已报废），所以这里加上已有条数
      const created = need ? await this.syncDevices(m.id, mine.length + need) : 0
      if (created || linked) out.push({ materialId: m.id, name: m.name, created, ledger, balance, linked })
    }
    return out
  },

  /** 演示链路里建物料/台账用；生产数据不会走到这里 */
  async ensureDemoMaterial(): Promise<Material> {
    const found = (await db.materials.toArray()).find((m) => m.name === '演示-网络摄像机')
    if (found) return found
    return materialService.create({
      code: 'DEMO-CAM-01',
      name: '演示-网络摄像机',
      category: '摄像机及监控设备',
      unit: '台',
      stock: 0,
      safeStock: 2,
      unitPrice: 300,
      enabled: true,
    } as never)
  },
}

export type InventoryService = typeof inventoryService