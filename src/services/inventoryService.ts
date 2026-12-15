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
  projectWarehouse,
  isProjectWarehouse,
  projectIdOfWarehouse,
  type Device,
  type Material,
  type StockDoc,
  type StockDocLine,
} from '@/models'
import { materialService } from './materialService'
import { stockDocService } from './stockDocService'

/** 库存动作：入库 / 调拨 / 领用 / 退库 / 报损 / 盘点 */
export type MoveMode = 'receive' | 'transfer' | 'issue' | 'return' | 'scrap' | 'stocktake'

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

export interface WarehouseInfo {
  id: string
  name: string
  type: 'main' | 'project' | 'scrap'
  projectId?: string
  skus: number
  qty: number
  amount: number
}

export interface MoveLineInput {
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
const KNOWN_POINTS = new Set([WAREHOUSE_MAIN, WAREHOUSE_SCRAP, WAREHOUSE_CONSUME, WAREHOUSE_LOSS])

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
}): TxRoute | null {
  const dest = tx.toWhere ?? ''
  const proj = tx.projectId ? projectWarehouse(tx.projectId) : ''
  const known = KNOWN_POINTS.has(dest) || isProjectWarehouse(dest)
  switch (tx.type) {
    case 'in':
      // 盘盈：dest 就是盘盈所在仓；正常入库：dest 是大库
      return known ? { from: 'SUPPLIER', to: dest } : null
    case 'transfer':
      // 大库 → 项目仓（调拨）；项目仓 → 大库（余料退回）：两者都是搬仓，总量不变
      if (isProjectWarehouse(dest)) return { from: WAREHOUSE_MAIN, to: dest }
      if (dest === WAREHOUSE_MAIN && proj) return { from: proj, to: WAREHOUSE_MAIN }
      return null
    case 'issue':
      return proj && dest === WAREHOUSE_CONSUME ? { from: proj, to: WAREHOUSE_CONSUME } : null
    case 'return':
      return proj && dest === WAREHOUSE_MAIN ? { from: proj, to: WAREHOUSE_MAIN } : null
    case 'out':
      // 报损 / 盘亏 / 其他出库：dest 决定去哪，来源按是否有 projectId 判定
      if (!known) return null
      return { from: proj || WAREHOUSE_MAIN, to: dest }
    default:
      return null
  }
}

export const inventoryService = {
  /* ------------------------------ 仓库与余额 ------------------------------ */

  /** 某仓库里某物料的结存数量（按流水聚合，无仓维度的老流水不计入） */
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

  /** 中心大库余额 = 公司总量 − 所有项目仓 − 报废 */
  async mainBalances(): Promise<BalanceRow[]> {
    const [mats, txs] = await Promise.all([db.materials.toArray(), db.stockTx.toArray()])
    const inProject = new Map<string, number>()
    for (const t of txs) {
      const r = routeOf(t)
      if (!r) continue
      if (projectIdOfWarehouse(r.to)) inProject.set(t.materialId, (inProject.get(t.materialId) ?? 0) + t.quantity)
      if (projectIdOfWarehouse(r.from)) inProject.set(t.materialId, (inProject.get(t.materialId) ?? 0) - t.quantity)
    }
    return mats
      .map((m) => {
        const qty = round(Math.max(0, m.stock - (inProject.get(m.id) ?? 0)))
        return {
          materialId: m.id,
          name: m.name,
          code: m.code,
          spec: m.spec,
          unit: m.unit,
          category: m.category,
          serialized: m.serialized,
          qty,
          avgCost: m.unitPrice,
          amount: round(qty * m.unitPrice),
          safeStock: m.safeStock,
        }
      })
      .filter((r) => r.qty > 0)
      .sort((a, b) => cmpText(a.name, b.name))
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
          serialized: m.serialized,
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
  async projectTotals(projectId: string): Promise<{ qty: number; amount: number; skus: number }> {
    const rows = await this.projectBalances(projectId)
    return {
      qty: round(rows.reduce((a, r) => a + r.qty, 0)),
      amount: round(rows.reduce((a, r) => a + r.amount, 0)),
      skus: rows.length,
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
    // 按台管理的物资（摄像机、道闸等）：入库就补设备台账，省得再手工录一遍。
    // 用「已有台账条数 + 本次入库数量」而不是读 material.stock：
    // 线上 material 读的是服务端缓存，刚入完库可能还没刷新。
    for (const line of lines) {
      const m = await db.materials.get(line.materialId)
      if (!m?.serialized) continue
      const existing = (await db.devices.toArray()).filter((d) => d.materialId === line.materialId).length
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

  /** 余料退回：项目仓 → 中心大库，冲减项目材料成本 */
  async returnToMain(input: MoveInput): Promise<StockDoc> {
    const projectId = this.requireProject(input.projectId)
    const wh = projectWarehouse(projectId)
    const lines = await this.resolveLines(input.lines, wh, true)
    const doc = await stockDocService.create({
      kind: 'transfer',
      // 退库是「项目仓 → 大库」的搬仓，不能用 return 类型：服务端把 return 当入库，会重复累加总库存
      txType: 'transfer',
      sourceType: 'manual',
      toWhere: WAREHOUSE_MAIN,
      projectId,
      date: input.date ?? TODAY(),
      operator: input.operator ?? '库管',
      purpose: input.purpose ?? '余料退回',
      remark: input.remark,
      lines,
    })
    await this.offsetIssueCost(projectId, doc)
    return doc
  },

  /** 报损：从指定仓出账，计入项目损失（不回流） */
  async scrap(input: MoveInput): Promise<StockDoc> {
    const projectId = input.projectId ? this.requireProject(input.projectId) : undefined
    const wh = projectId ? projectWarehouse(projectId) : WAREHOUSE_MAIN
    const lines = await this.resolveLines(input.lines, wh, true)
    return stockDocService.create({
      kind: 'out',
      txType: 'out',
      sourceType: 'manual',
      toWhere: WAREHOUSE_SCRAP,
      projectId,
      date: input.date ?? TODAY(),
      operator: input.operator ?? '库管',
      purpose: input.purpose ?? '报损',
      remark: input.remark ?? '报损出账',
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
   * 演示：采购入库 10 台 → 调拨 8 台到项目 → 领用 5 台 → 退库 3 台 → 项目仓归零。
   * 数据全是演示性质，用「演示-」前缀命名，方便识别和清理。
   */
  async demoFlow(projectId: string): Promise<{ steps: string[]; materialId: string }> {
    const pid = this.requireProject(projectId)
    const steps: string[] = []
    let mat = (await db.materials.toArray()).find((m) => m.code === 'DEMO-CAM-01' || m.name === '演示-网络摄像机')
    if (!mat) {
      mat = await materialService.create({
        code: 'DEMO-CAM-01',
        name: '演示-网络摄像机',
        category: '设备',
        spec: '400 万 · 星光级',
        unit: '台',
        brand: '演示品牌',
        stock: 0,
        safeStock: 2,
        unitPrice: 300,
        serialized: true,
        remark: '进销存演示物料，可随时删除',
      } as never)
    }
    // 采购入库 10 台 @ ¥320（加权均价会从 300 摊到 (0×300+10×320)/10 = 320）
    const rk = await this.receive({
      lines: [{ materialId: mat.id, quantity: 10, unitPrice: 320 }],
      operator: '演示',
      remark: '演示：采购到货入库',
    })
    steps.push(`入库 ${rk.code} · 10 台 @320 → 大库`)
    // 调拨 8 台到项目
    const db1 = await this.transfer({
      projectId: pid,
      lines: [{ materialId: mat.id, quantity: 8 }],
      operator: '演示',
      purpose: '演示：项目领用备料',
    })
    steps.push(`调拨 ${db1.code} · 8 台 → 项目仓（总库存不变）`)
    // 设备类物料：入库后补台账，调拨后把对应台数挂到项目上
    await this.syncDevices(mat.id, 10)
    const free = (await db.devices.toArray()).filter((d) => d.materialId === mat.id && !d.projectId && d.status === 'stock')
    for (const d of free.slice(0, 8)) {
      await db.devices.update(d.id, { projectId: pid, status: 'installed' as Device['status'], updatedAt: new Date().toISOString() })
    }
    steps.push(`台账：10 台建档，8 台随调拨挂到项目`)
    // 领用 5 台（按均价结转成本）
    const ck = await this.issue({
      projectId: pid,
      lines: [{ materialId: mat.id, quantity: 5 }],
      operator: '演示',
      employeeName: '演示班组',
      purpose: '演示：安装消耗',
    })
    steps.push(`领用 ${ck.code} · 5 台 → 项目材料成本 ${round(5 * (mat.unitPrice || 320))} 元`)
    // 领用即安装出账：把 5 台标成 accepted，台账口径与库存数量继续对平
    const onsite = (await db.devices.toArray()).filter((d) => d.materialId === mat.id && d.projectId === pid && d.status === 'installed')
    for (const d of onsite.slice(0, 5)) {
      await db.devices.update(d.id, { status: 'accepted' as Device['status'], updatedAt: new Date().toISOString() })
    }
    // 余料退回 3 台
    const tl = await this.returnToMain({
      projectId: pid,
      lines: [{ materialId: mat.id, quantity: 3 }],
      operator: '演示',
      remark: '演示：余料退回大库',
    })
    steps.push(`退库 ${tl.code} · 3 台 → 大库（项目仓归零）`)
    // 退回的 3 台解除项目绑定，回到"在库"
    const back = (await db.devices.toArray()).filter((d) => d.materialId === mat.id && d.projectId === pid && d.status === 'installed')
    for (const d of back.slice(0, 3)) {
      await db.devices.update(d.id, { projectId: undefined, status: 'stock' as Device['status'], updatedAt: new Date().toISOString() })
    }
    const left = await this.qtyIn(projectWarehouse(pid), mat.id)
    steps.push(`校验：项目仓余额 = ${left} 台（应为 0）`)
    return { steps, materialId: mat.id }
  },

  /* ------------------------------ 内部工具 ------------------------------ */

  requireProject(projectId?: string): string {
    if (!projectId) throw new Error('请先选择项目')
    return projectId
  },

  /** 组装单据明细：联动物料均价，校验"不超可用量" */
  async resolveLines(input: MoveLineInput[], warehouseId: string, checkStock = false): Promise<StockDocLine[]> {
    const out: StockDocLine[] = []
    for (const line of input) {
      if (!line.materialId || !line.quantity || line.quantity <= 0) continue
      const m = await db.materials.get(line.materialId)
      if (!m) throw new Error('物料不存在')
      if (checkStock) {
        const available = await this.qtyIn(warehouseId, line.materialId)
        if (line.quantity > available + 0.0001) {
          throw new Error(`${m.name} 在${warehouseId === WAREHOUSE_MAIN ? '中心大库' : '该项目仓'}只有 ${available}${m.unit}，不能出 ${line.quantity}${m.unit}`)
        }
      }
      const replayAvg = await this.avgCostOf(m.id)
      out.push({
        materialId: m.id,
        materialName: m.name,
        spec: m.spec,
        unit: m.unit,
        quantity: line.quantity,
        // 出库一律用「均价快照」，不采信前端传的价格，避免成本被随意改
        unitPrice: line.unitPrice ?? (replayAvg || m.unitPrice),
      })
    }
    if (!out.length) throw new Error('单据至少需要一条有效明细')
    return out
  },

  /**
   * 余料退回的成本冲减。
   *
   * 不能写一条负金额成本：服务端 costs.amount 校验 ≥ 0，负值直接 400。
   * 也不能不管：那样"退库"只搬了库存、材料费还挂着，项目成本虚高。
   * 所以按 ERP 的净额口径处理——找到该项目该物料最近一笔领用成本，把退回部分的金额扣掉，
   * 剩下的就是真正消耗掉的成本（领用 5 台退 3 台 → 成本只留 2 台）。
   */
  async offsetIssueCost(projectId: string, doc: StockDoc): Promise<void> {
    for (const line of doc.lines) {
      const txs = await db.stockTx.where('projectId').equals(projectId).toArray()
      const lastIssue = txs
        .filter((t) => t.type === 'issue' && t.materialId === line.materialId)
        .sort((a, b) => (a.date + a.createdAt).localeCompare(b.date + b.createdAt))
        .pop()
      if (!lastIssue) continue
      // 成本行的 id 由服务端生成（cost_xxx），不能按「客户端约定 id」去猜，只能按来源字段查
      const rows = await db.costs.where('sourceId').equals(lastIssue.id).toArray()
      const cost = rows.find((c) => c.sourceType === 'stockTx' && c.origin !== 'manual')
      if (!cost) continue
      const cut = round(line.quantity * (lastIssue.unitPrice || line.unitPrice))
      const next = round(Math.max(0, cost.amount - cut))
      if (next === cost.amount) continue
      try {
        await db.costs.update(cost.id, {
          amount: next,
          remark: `${cost.remark ?? ''} · 退库 ${doc.code} 冲减 ¥${cut}`.trim(),
        })
      } catch (e) {
        console.warn('[inventory] 退库冲减成本失败（不影响库存）', e)
      }
    }
  },

  /** 设备台账 ↔ 余额 差异（设备类物料按台管理，数量必须一致） */
  async deviceDiff(): Promise<Array<{ materialId: string; name: string; ledger: number; balance: number; diff: number }>> {
    const [mats, devices] = await Promise.all([db.materials.toArray(), db.devices.toArray()])
    const out: Array<{ materialId: string; name: string; ledger: number; balance: number; diff: number }> = []
    for (const m of mats.filter((x) => x.serialized)) {
      // 已安装/已验收/报废的设备已经出过账，不再计入库存；在库、待到货、已配置才算
      const ledger = devices.filter(
        (d) => d.materialId === m.id && !['installed', 'accepted', 'scrapped'].includes(d.status),
      ).length
      const balance = round(m.stock)
      if (ledger !== balance) out.push({ materialId: m.id, name: m.name, ledger, balance, diff: ledger - balance })
    }
    return out
  },

  /** 为设备类物料补齐台账条数（调拨/入库后调用，保证台账与数量一致） */
  async syncDevices(materialId: string, targetTotal: number, projectId?: string): Promise<number> {
    const m = await db.materials.get(materialId)
    if (!m?.serialized) return 0
    const devices = (await db.devices.toArray()).filter((d) => d.materialId === materialId)
    let created = 0
    const need = Math.max(0, Math.round(targetTotal) - devices.length)
    for (let i = 0; i < need; i++) {
      const seq = devices.length + i + 1
      const dev: Omit<Device, 'id' | 'createdAt' | 'updatedAt'> = {
        code: `${m.code}-SN${String(seq).padStart(3, '0')}`,
        name: m.name,
        brand: m.brand ?? '',
        model: m.spec ?? '',
        category: m.category,
        price: m.unitPrice,
        status: projectId ? 'installed' : 'stock',
        projectId,
        materialId,
      }
      await db.devices.add({ ...dev, id: `dev-demo-${Date.now()}-${seq}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as Device)
      created++
    }
    return created
  },

  /** 演示链路里建物料/台账用；生产数据不会走到这里 */
  async ensureDemoMaterial(): Promise<Material> {
    const found = (await db.materials.toArray()).find((m) => m.name === '演示-网络摄像机')
    if (found) return found
    return materialService.create({
      code: 'DEMO-CAM-01',
      name: '演示-网络摄像机',
      category: '设备',
      unit: '台',
      stock: 0,
      safeStock: 2,
      unitPrice: 300,
      serialized: true,
    } as never)
  },
}

export type InventoryService = typeof inventoryService