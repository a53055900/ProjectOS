import { db } from '@/database'
import { createRepository } from './base'
import { upsertAutoCost, removeAutoCost } from '@/automation/engine'
import { TODAY, n2 } from '@/utils'
import type { Material, StockTransaction, StockTxType, PurchaseOrder, PurchaseOrderItem } from '@/models'
import { cmpText } from '@/utils/sort'

const matRepo = createRepository<Material>(db.materials, 'mat')
const txRepo = createRepository<StockTransaction>(db.stockTx, 'stx')

export const materialService = {
  ...matRepo,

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
    const m = await matRepo.get(tx.materialId)
    if (m) {
      // 库存增减代数：进货 / 返库 +，出库 / 领用 -
      const sign = tx.type === 'in' || tx.type === 'return' ? 1 : -1
      await matRepo.update(m.id, { stock: Math.max(0, m.stock + sign * tx.quantity) } as Partial<Material>)
      /**
       * 出库 / 领用 自动生成项目材料成本。
       *
       * 生产（remote）环境不在这里记：服务端补丁 cost.cjs 已按"流水 id"幂等记账，
       * 并对改数量、删流水做同步与冲销。前端再记一条会变成两条不同 id 的成本，
       * 财务上就是材料费翻倍（线上实测领用 1 个摄像头，账面出现 2×300）。
       * 只有本地/测试数据源（没有后端）才由前端兜底记账。
       */
      const localOnly = matRepo.source.mode === 'local'
      if (localOnly && (tx.type === 'out' || tx.type === 'issue') && tx.projectId) {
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
    })
    return { diff }
  },

  async removeTx(id: string): Promise<void> {
    const tx = await txRepo.get(id)
    if (!tx) return
    const m = await matRepo.get(tx.materialId)
    if (m) {
      // 删除流水需回滚库存：与 addTx 符号相反
      const sign = tx.type === 'in' || tx.type === 'return' ? 1 : -1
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
