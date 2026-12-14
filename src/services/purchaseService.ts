import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import { n2, makeCode, TODAY } from '@/utils'
import { materialService } from '@/services/materialService'
import type { PurchaseOrder, PurchaseOrderItem } from '@/models'
import { cmpText } from '@/utils/sort'

const orderRepo = createRepository<PurchaseOrder>(db.orders, 'po')
const itemRepo = createRepository<PurchaseOrderItem>(db.orderItems, 'poi')

/** 采购管理（P1-2）：申请 → 审批 → 下单 → 到货 → 回写 BOM */
export const purchaseService = {
  ...orderRepo,

  async nextCode(): Promise<string> {
    const all = await orderRepo.list()
    return makeCode('CG', all.length + 1)
  },

  async byProject(projectId: string): Promise<PurchaseOrder[]> {
    const list = await db.orders.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.orderDate, a.orderDate))
  },

  async items(orderId: string): Promise<PurchaseOrderItem[]> {
    return db.orderItems.where('orderId').equals(orderId).toArray()
  },

  async allItems(): Promise<PurchaseOrderItem[]> {
    return db.orderItems.toArray()
  },

  /** 新建采购单（含明细） */
  async createWithItems(
    order: Omit<PurchaseOrder, 'id' | 'createdAt' | 'updatedAt' | 'amount'> & { id?: string },
    items: Omit<PurchaseOrderItem, 'id' | 'createdAt' | 'updatedAt' | 'orderId'>[],
  ): Promise<PurchaseOrder> {
    const amount = n2(items.reduce((a, i) => a + i.quantity * i.unitPrice, 0))
    const rec = await orderRepo.create({ ...order, code: order.code || (await this.nextCode()), amount })
    const now = new Date().toISOString()
    await db.orderItems.bulkPut(
      items.map((i) => ({ ...i, orderId: rec.id, id: `poi_${rec.id}_${Math.random().toString(36).slice(2, 8)}`, createdAt: now, updatedAt: now })),
    )
    await dispatch({ type: 'bom:recalc', projectId: rec.projectId })
    await dispatch({ type: 'project:recalc', projectId: rec.projectId })
    return rec
  },

  async update(id: string, patch: Partial<PurchaseOrder>): Promise<void> {
    await orderRepo.update(id, patch)
    await this.refreshAmount(id)
  },

  async remove(id: string): Promise<void> {
    const items = await this.items(id)
    await itemRepo.bulkRemove(items.map((i) => i.id))
    const cur = await orderRepo.get(id)
    await orderRepo.remove(id)
    if (cur) {
      await dispatch({ type: 'bom:recalc', projectId: cur.projectId })
      await dispatch({ type: 'project:recalc', projectId: cur.projectId })
    }
  },

  async refreshAmount(id: string): Promise<void> {
    const items = await this.items(id)
    await orderRepo.update(id, { amount: n2(items.reduce((a, i) => a + i.quantity * i.unitPrice, 0)) })
  },

  /**
   * 到货登记：回写明细到货量 → 采购单状态
   * 若明细关联了库存物料（materialId），本次增量到货会自动生成一条「进货」库存流水并增加库存，
   * 流水带 purchaseOrderId / purchaseItemId 标记，删除时自动回滚到货量（见 materialService.removeTx）。
   */
  async receive(orderId: string, itemId: string, qty: number): Promise<void> {
    const it = await itemRepo.get(itemId)
    if (!it) return
    const oldReceived = it.receivedQty
    const newReceived = Math.min(it.quantity, n2(oldReceived + qty))
    const delta = n2(newReceived - oldReceived)
    await itemRepo.update(itemId, { receivedQty: newReceived })
    const order = await orderRepo.get(orderId)
    if (!order) return
    const items = await this.items(orderId)
    const done = items.every((i) => i.receivedQty >= i.quantity)
    const partial = items.some((i) => i.receivedQty > 0)
    await orderRepo.update(orderId, {
      status: done ? 'received' : partial ? 'partial' : order.status,
      amount: n2(items.reduce((a, i) => a + i.quantity * i.unitPrice, 0)),
    })
    // 增量到货且明细关联物料 → 自动生成入库流水（幂等：delta 为 0 不重复入库）
    if (delta > 0 && it.materialId) {
      await materialService.addTx({
        materialId: it.materialId,
        type: 'in',
        quantity: delta,
        unitPrice: it.unitPrice,
        projectId: order.projectId,
        supplierId: order.supplierId,
        operator: order.approver || '采购到货',
        date: TODAY(),
        purchaseOrderId: orderId,
        purchaseItemId: itemId,
        remark: `采购到货 ${order.code}`,
      })
    }
    await dispatch({ type: 'bom:recalc', projectId: order.projectId })
    await dispatch({ type: 'project:recalc', projectId: order.projectId })
  },

  /** 供应商维度采购汇总 */
  async summary(projectId?: string) {
    const [orders, items] = await Promise.all([orderRepo.list(), db.orderItems.toArray()])
    const list = projectId ? orders.filter((o) => o.projectId === projectId) : orders
    const ids = new Set(list.map((o) => o.id))
    const own = items.filter((i) => ids.has(i.orderId))
    return {
      count: list.length,
      amount: n2(list.reduce((a, o) => a + o.amount, 0)),
      receivedAmount: n2(own.reduce((a, i) => a + i.receivedQty * i.unitPrice, 0)),
      pending: list.filter((o) => o.status !== 'received' && o.status !== 'canceled').length,
    }
  },
}

export const purchaseItemService = {
  ...itemRepo,
}
