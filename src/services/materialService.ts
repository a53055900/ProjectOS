import { db } from '@/database'
import { createRepository } from './base'
import { upsertAutoCost, removeAutoCost } from '@/automation/engine'
import { TODAY, n2 } from '@/utils'
import { TX_STOCK_EFFECT, type Material, type StockTransaction, type StockTxType, type PurchaseOrder, type PurchaseOrderItem } from '@/models'
import { cmpText } from '@/utils/sort'

const matRepo = createRepository<Material>(db.materials, 'mat')
const txRepo = createRepository<StockTransaction>(db.stockTx, 'stx')

export const materialService = {
  ...matRepo,

  /**
   * 新建物料（95+ 方案 05 / B1）：
   * 新档一律零库存建档；表单/导入里填的「期初库存」单独生成一张期初入库单，
   * 由单据驱动流水与库存。这样每条库存流水都能回查到来源单，
   * 不会出现「有库存、没有单据」的孤儿账，也不会再靠改 materials.stock 拍数。
   */
  async create(data: Omit<Material, 'id' | 'createdAt' | 'updatedAt'> & { operator?: string }) {
    const opening = n2(Number((data as { stock?: number }).stock ?? 0))
    if (!(opening > 0)) return matRepo.create(data)

    const { operator, ...rest } = data as typeof data & { operator?: string }
    const material = await matRepo.create({ ...rest, stock: 0 } as Omit<Material, 'id' | 'createdAt' | 'updatedAt'>)
    try {
      const { stockDocService } = await import('./stockDocService')
      await stockDocService.create({
        kind: 'in',
        txType: 'in',
        sourceType: 'manual',
        purpose: '期初建账',
        toWhere: 'MAIN',
        date: TODAY(),
        operator: operator || '系统',
        remark: `期初建账 · ${material.name} ${opening}${material.unit ?? ''}`,
        lines: [
          {
            materialId: material.id,
            materialName: material.name,
            spec: material.spec,
            unit: material.unit,
            quantity: opening,
            unitPrice: n2(material.unitPrice ?? material.refPrice ?? 0),
          },
        ],
      })
    } catch (error) {
      // 物料已经零库存建档，期初单没建成：不偷偷改库存，明确让用户补一张入库单
      throw new Error(
        `物料「${material.name}」已建档，但期初入库单生成失败（${(error as Error).message}）。请到库存中心手工补一张入库单，或在物料档案里把库存改为 0 后重试。`,
      )
    }
    return (await matRepo.get(material.id)) ?? material
  },

  /** 库存预警：低于安全库存 */
  async lowStock(): Promise<Material[]> {
    const all = await matRepo.list()
    return all.filter((m) => m.stock <= m.safeStock).sort((a, b) => a.stock - b.stock)
  },

  /** 出入库流水（可按 SKU / 类型过滤；默认按时间倒序） */
  async transactions(materialId?: string, type?: StockTxType): Promise<StockTransaction[]> {
    const all = await db.stockTx.toArray()
    const list = all.filter(
      (t) => (!materialId || t.materialId === materialId) && (!type || t.type === type),
    )
    return list.sort((a, b) => cmpText(b.date, a.date))
  },

  /** SKU 完整生命周期：返回物料主数据 + 按时间升序的全部库存流水（入库→出库→领用→返库） */
  async lifecycle(materialId: string) {
    const material = await matRepo.get(materialId)
    const events = (await this.transactions(materialId)).slice().sort((a, b) => cmpText(a.date, b.date))
    return { material, events }
  },

  async addTx(input: Omit<StockTransaction, 'id' | 'createdAt' | 'updatedAt'>): Promise<StockTransaction> {
    const tx = await txRepo.create(input)
    const remote = matRepo.source.mode !== 'local'
    /**
     * 线上（remote）库存与均价由服务端按流水驱动（business.cjs 的 applyStock / applyAvgPrice）。
     * 客户端再 PATCH 一次 materials 会撞上服务端刚改过的 updatedAt → 409 VERSION_CONFLICT，
     * 表现就是「入库单据建好了、流水也在，但整个动作序列在这里断掉」。
     * 所以 remote 模式下只写流水，物料表交给服务端。
     */
    const m = await matRepo.get(tx.materialId)
    if (m && !remote) {
      // 库存增减代数统一由 TX_STOCK_EFFECT 定义：调拨是 0（货只是换了仓，公司总量不变）
      const sign = TX_STOCK_EFFECT[tx.type] ?? 1
      const nextStock = Math.max(0, n2(m.stock + sign * tx.quantity))
      const patch: Partial<Material> = { stock: nextStock }
      /**
       * 移动加权平均：入库就把新均价摊平，出库用均价结转成本。
       * 不做这一步的话，出库一直拿"物料当前单价"当成本，改一次价，历史成本口径就乱了。
       */
      if (tx.type === 'in' && tx.quantity > 0 && tx.unitPrice > 0) {
        const beforeQty = Math.max(0, m.stock)
        const beforeAmount = beforeQty * m.unitPrice
        const addAmount = tx.quantity * tx.unitPrice
        const totalQty = beforeQty + tx.quantity
        if (totalQty > 0) patch.unitPrice = n2((beforeAmount + addAmount) / totalQty)
      }
      await matRepo.update(m.id, patch)
      /**
       * 出库 / 领用 自动生成项目材料成本。
       *
       * 生产（remote）环境不在这里记：服务端补丁 cost.cjs 已按"流水 id"幂等记账，
       * 并对改数量、删流水做同步与冲销。前端再记一条会变成两条不同 id 的成本，
       * 财务上就是材料费翻倍（线上实测领用 1 个摄像头，账面出现 2×300）。
       * 只有本地/测试数据源（没有后端）才由前端兜底记账。
       */
      const localOnly = matRepo.source.mode === 'local'
      // 只有真正消耗（out/issue）才进项目成本；调拨/退库不动成本
      if (localOnly && TX_STOCK_EFFECT[tx.type] === -1 && tx.projectId) {
        await upsertAutoCost({
          projectId: tx.projectId,
          category: 'material',
          amount: tx.quantity * tx.unitPrice,
          date: tx.date || TODAY(),
          title: tx.type === 'issue' ? `材料领用 · ${m.name}` : `材料出库 · ${m.name}`,
          remark: `${tx.quantity}${m.unit} × ¥${tx.unitPrice}`,
          sourceId: tx.id,
          sourceType: 'stockTx',
        })
      }
    }
    return tx
  },


  /**
   * 盘点：按实盘数把账面调到实数。
   * 盘盈生成一条「进货」流水、盘亏生成一条「出库」流水（不挂项目，不进成本），
   * 数量和方向都可追溯，避免直接改 materials.stock。
   */
  async stocktake(materialId: string, realStock: number, remark = ''): Promise<{ diff: number }> {
    const m = await matRepo.get(materialId)
    if (!m) return { diff: 0 }
    const diff = n2(realStock - m.stock)
    if (diff === 0) return { diff: 0 }
    await this.addTx({
      materialId,
      type: diff > 0 ? 'in' : 'out',
      quantity: Math.abs(diff),
      unitPrice: 0,
      operator: '盘点',
      date: TODAY(),
      remark: `盘点${diff > 0 ? '盘盈' : '盘亏'}：账面 ${m.stock} → 实盘 ${realStock}${remark ? ` · ${remark}` : ''}`,
      toWhere: diff < 0 ? '盘点调整' : undefined,
      // 服务端要求流水必须有单据来源，盘点调整是唯一放行的无单据入口（origin=manual + 盘点备注）
      origin: 'manual',
    })
    return { diff }
  },

  async removeTx(id: string): Promise<void> {
    const tx = await txRepo.get(id)
    if (!tx) return
    const m = await matRepo.get(tx.materialId)
    if (m) {
      // 删除流水需回滚库存：与 addTx 符号相反
      const sign = TX_STOCK_EFFECT[tx.type] ?? 1
      const rollback = -sign * tx.quantity
      await matRepo.update(m.id, { stock: Math.max(0, m.stock + rollback) } as Partial<Material>)
    }
    // 若该流水由采购到货自动生成，回滚采购明细到货量并同步采购单状态（直接操作 db 避免循环依赖）
    if (tx.purchaseOrderId && tx.purchaseItemId) {
      const oi = await db.orderItems.get(tx.purchaseItemId)
      if (oi) {
        await db.orderItems.update(tx.purchaseItemId, {
          receivedQty: Math.max(0, n2(oi.receivedQty - tx.quantity)),
        } as Partial<PurchaseOrderItem>)
      }
      const order = await db.orders.get(tx.purchaseOrderId)
      if (order) {
        const items = await db.orderItems.where('orderId').equals(tx.purchaseOrderId).toArray()
        const done = items.every((i) => i.receivedQty >= i.quantity)
        const partial = items.some((i) => i.receivedQty > 0)
        await db.orders.update(tx.purchaseOrderId, {
          status: done ? 'received' : partial ? 'partial' : 'pending',
        } as Partial<PurchaseOrder>)
      }
    }
    await txRepo.remove(id)
    // 服务端会按流水冲销成本；本地模式才需要前端自己撤
    if (matRepo.source.mode === 'local') await removeAutoCost('stockTx', id)
  },

  /** 库存总览 */
  async overview() {
    const all = await matRepo.list()
    return {
      sku: all.length,
      quantity: all.reduce((a, m) => a + m.stock, 0),
      value: all.reduce((a, m) => a + m.stock * m.unitPrice, 0),
      low: all.filter((m) => m.stock <= m.safeStock).length,
      byCategory: Object.entries(
        all.reduce<Record<string, number>>((acc, m) => {
          acc[m.category] = (acc[m.category] ?? 0) + m.stock * m.unitPrice
          return acc
        }, {}),
      ).map(([name, value]) => ({ name, value })),
    }
  },

  /** 项目领用统计 */
  async projectUsage(projectId: string) {
    const [txs, mats] = await Promise.all([db.stockTx.toArray(), matRepo.list()])
    const map = new Map(mats.map((m) => [m.id, m]))
    return txs
      .filter((t) => t.projectId === projectId && t.type === 'out')
      .map((t) => ({ ...t, material: map.get(t.materialId) }))
      .sort((a, b) => cmpText(b.date, a.date))
  },
}
