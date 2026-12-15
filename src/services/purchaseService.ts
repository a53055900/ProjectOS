import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import { n2, makeCode, TODAY } from '@/utils'
import { stockDocService } from './stockDocService'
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
    if (it.orderId!==orderId || qty<=0) throw new Error('请核对采购明细和数量')
    await this.receiveLines(orderId,[{...it, quantity:Math.min(qty,it.quantity-it.receivedQty)}])
  },
  async receiveLines(orderId:string, rows: (PurchaseOrderItem & {serials?:string[]})[]):Promise<void>{
    const order = await orderRepo.get(orderId)
    if (!order) throw new Error('采购单不存在')
    const pending=rows.filter(r=>r.quantity>0)
    const services=pending.filter(r=>!r.materialId && ['次','项','工日','人日','小时'].includes(r.unit || ''))
    if (services.length && services.length===pending.length) {
      await stockDocService.applyReceived(orderId,services.map(r=>({materialId:'',materialName:r.name,purchaseItemId:r.id,quantity:r.quantity,unitPrice:r.unitPrice})))
      return
    }
    const lines=pending.map(r=>{
      if (!r.materialId || r.orderId!==order.id) throw new Error('请先把每一项采购明细关联到正确的物料档案')
      return {serials:r.serials, materialId:r.materialId, purchaseItemId:r.id, materialName:r.name, quantity:r.quantity, unitPrice:r.unitPrice}
    })
    if (!lines.length) return
    await stockDocService.create({kind:'in',txType:'in',sourceType:'purchase',sourceId:order.id,sourceCode:order.code,
      supplierId:order.supplierId,supplierName:order.supplierName,projectId:order.projectId,toWhere:'MAIN',
      operator:order.approver || '采购到货',date:TODAY(),lines})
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
