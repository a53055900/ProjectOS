import { db } from '@/database'
import { createRepository } from './base'
import { n2 } from '@/utils'
import { cmpText } from '@/utils/sort'
import type { SupplierPayment } from '@/models'

const repo = createRepository<SupplierPayment>(db.supplierPayments, 'spay')

export interface SupplierPayableRow {
  key: string
  supplierId?: string
  supplierName: string
  /** 采购总额（含税前的下单金额） */
  purchaseAmount: number
  /** 已付款 */
  paidAmount: number
  creditAmount?: number
  /** 未付款 = 采购 − 已付 */
  unpaidAmount: number
  orderCount: number
  lastOrderDate?: string
  lastPayDate?: string
}

/**
 * 供应商应付款。
 *
 * 口径说明（故意保守）：
 * - 采购额取采购单 `amount`（已下单的金额），不取「已到货金额」——到货只是进度，欠款看的是订单；
 * - 付款额取付款记录合计，与采购单不强制一一对应（小公司常按季度合并付款）；
 * - 未付 = 采购 − 已付，允许为负（预付/多付），页面会标出来。
 */
export const supplierPaymentService = {
  ...repo,

  async listBySupplier(supplierId?: string): Promise<SupplierPayment[]> {
    const all = await repo.list()
    const rows = supplierId ? all.filter((p) => p.supplierId === supplierId) : all
    return rows.sort((a, b) => cmpText(b.payDate + b.id, a.payDate + a.id))
  },

  /** 供应商往来汇总（应付 / 已付 / 未付） */
  async payables(): Promise<SupplierPayableRow[]> {
    const [orders, pays] = await Promise.all([db.orders.toArray(), repo.list()])
    const map = new Map<string, SupplierPayableRow>()
    const keyOf = (id?: string, name?: string) => id || name || '未知供应商'
    for (const o of orders) {
      if (o.status === 'canceled' || o.status === 'draft') continue
      const key = keyOf(o.supplierId, o.supplierName)
      const row =
        map.get(key) ??
        ({
          key,
          supplierId: o.supplierId,
          supplierName: o.supplierName || '未知供应商',
          purchaseAmount: 0,
          paidAmount: 0,
          unpaidAmount: 0,
          orderCount: 0,
        } as SupplierPayableRow)
      row.purchaseAmount = n2(row.purchaseAmount + (o.amount ?? 0))
      row.orderCount += 1
      if (!row.lastOrderDate || o.orderDate > row.lastOrderDate) row.lastOrderDate = o.orderDate
      map.set(key, row)
    }
    for (const p of pays) {
      const key = keyOf(p.supplierId, p.supplierName)
      const row =
        map.get(key) ??
        ({
          key,
          supplierId: p.supplierId,
          supplierName: p.supplierName || '未知供应商',
          purchaseAmount: 0,
          paidAmount: 0,
          unpaidAmount: 0,
          orderCount: 0,
        } as SupplierPayableRow)
      row.paidAmount = n2(row.paidAmount + (p.amount ?? 0))
      if (!row.lastPayDate || p.payDate > row.lastPayDate) row.lastPayDate = p.payDate
      map.set(key, row)
    }
    for (const doc of await db.stockDocs.toArray()) {
      if (doc.voidedAt || doc.toWhere !== 'SUPPLIER' || doc.purpose !== '采购退货抵款') continue
      const order = orders.find(o=>o.id===doc.sourceId)
      if (!order || order.status==='draft' || order.status==='canceled') continue
      const row=map.get(keyOf(order.supplierId,order.supplierName))
      if(row) row.creditAmount=n2((row.creditAmount??0)+doc.amount)
    }
    const out = [...map.values()]
    for (const r of out) r.unpaidAmount = n2(r.purchaseAmount - (r.creditAmount??0) - r.paidAmount)
    return out.sort((a, b) => b.unpaidAmount - a.unpaidAmount)
  },

  async sumPaid(orderId: string): Promise<number> {
    const rows = await db.supplierPayments.where('orderId').equals(orderId).toArray()
    return n2(rows.reduce((a, r) => a + (r.amount ?? 0), 0))
  },
}

export type SupplierPaymentService = typeof supplierPaymentService