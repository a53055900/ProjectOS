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
/** 账龄分桶（天） */
export interface PayableAgingBucket {
  /** 0–30 天 */
  b30: number
  /** 31–60 天 */
  b60: number
  /** 61–90 天 */
  b90: number
  /** 90 天以上 */
  b90p: number
}

export interface PayableAgingRow extends PayableAgingBucket {
  key: string
  supplierId?: string
  supplierName: string
  /** 未付合计（与 payables 的 unpaidAmount 同口径，负数按 0 计） */
  unpaid: number
  /** 最老一笔未付的天数 */
  oldestDays: number
}

export const supplierPaymentService = {
  ...repo,

  /**
   * 应付账龄。
   *
   * 口径：付款不绑定到具体采购单（小公司常按季度合并付），所以按 **FIFO 冲销**——
   * 付款优先抵掉最早的采购单，剩下的再按订单日期落进账龄桶。
   * 这是应付账龄表的通行做法，比"按时间平均"更接近真实欠款结构。
   *
   * 只统计已下单（非 draft / canceled）的单据；已作废的订单不该形成欠款。
   */
  async aging(now = new Date()): Promise<PayableAgingRow[]> {
    const [orders, pays, docs] = await Promise.all([db.orders.toArray(), repo.list(), db.stockDocs.toArray()])
    const day = 86400000
    const keyOf = (id?: string, name?: string) => id || name || '未知供应商'
    const byKey = new Map<string, { supplierId?: string; supplierName: string; orders: Array<{ date: string; amount: number }>; paid: number }>()

    /* 采购退货抵款：钱没付也没欠，必须从原订单余额里扣掉，否则账龄会比应付虚高。
       按原订单（sourceId）扣，账龄才落在正确的时间桶里；作废的退货（voidedAt）不算。 */
    const creditByOrder = new Map<string, number>()
    for (const doc of docs) {
      if (doc.voidedAt || doc.toWhere !== 'SUPPLIER' || doc.purpose !== '采购退货抵款' || !doc.sourceId) continue
      creditByOrder.set(doc.sourceId, n2((creditByOrder.get(doc.sourceId) ?? 0) + Math.max(0, Number(doc.amount) || 0)))
    }

    for (const o of orders) {
      if (o.status === 'canceled' || o.status === 'draft') continue
      const key = keyOf(o.supplierId, o.supplierName)
      const row = byKey.get(key) ?? { supplierId: o.supplierId, supplierName: o.supplierName || '未知供应商', orders: [], paid: 0 }
      const net = n2(Math.max(0, Number(o.amount) || 0) - (creditByOrder.get(o.id) ?? 0))
      if (net > 0) row.orders.push({ date: o.orderDate || o.createdAt?.slice(0, 10) || '', amount: net })
      byKey.set(key, row)
    }
    for (const p of pays) {
      const key = keyOf(p.supplierId, p.supplierName)
      const row = byKey.get(key) ?? { supplierId: p.supplierId, supplierName: p.supplierName || '未知供应商', orders: [], paid: 0 }
      row.paid += Math.max(0, Number(p.amount) || 0)
      byKey.set(key, row)
    }

    const out: PayableAgingRow[] = []
    for (const [key, row] of byKey) {
      const list = row.orders.sort((a, b) => cmpText(a.date, b.date))
      // FIFO：把已付款依次抵掉最早的订单，剩下的才计账龄
      let left = row.paid
      const buckets = { b30: 0, b60: 0, b90: 0, b90p: 0 }
      let unpaid = 0
      let oldestDays = 0
      for (const o of list) {
        let remain = o.amount
        if (left > 0) {
          const off = Math.min(left, remain)
          left -= off
          remain -= off
        }
        if (remain <= 0) continue
        unpaid += remain
        const t = Date.parse(o.date)
        const days = Number.isFinite(t) ? Math.max(0, Math.floor((now.getTime() - t) / day)) : 0
        if (days > oldestDays) oldestDays = days
        if (days <= 30) buckets.b30 += remain
        else if (days <= 60) buckets.b60 += remain
        else if (days <= 90) buckets.b90 += remain
        else buckets.b90p += remain
      }
      out.push({
        key,
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        unpaid: n2(unpaid),
        oldestDays,
        b30: n2(buckets.b30),
        b60: n2(buckets.b60),
        b90: n2(buckets.b90),
        b90p: n2(buckets.b90p),
      })
    }
    return out.sort((a, b) => b.unpaid - a.unpaid)
  },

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
      if (doc.voidedAt || doc.toWhere !== 'SUPPLIER' || doc.purpose !== '采购退货抵款' || !doc.sourceId) continue
      const order = orders.find((o) => o.id === doc.sourceId)
      if (!order || order.status === 'draft' || order.status === 'canceled') continue
      const row = map.get(keyOf(order.supplierId, order.supplierName))
      if (row) row.creditAmount = n2((row.creditAmount ?? 0) + doc.amount)
    }
    const out = [...map.values()]
    /* 退货抵款不超过原单金额：抵多了只说明单价录错，不能把应付算成负数 */
    for (const r of out) {
      r.creditAmount = n2(Math.min(r.creditAmount ?? 0, r.purchaseAmount))
      r.unpaidAmount = n2(r.purchaseAmount - (r.creditAmount ?? 0) - r.paidAmount)
    }
    return out.sort((a, b) => b.unpaidAmount - a.unpaidAmount)
  },

  async sumPaid(orderId: string): Promise<number> {
    const rows = await db.supplierPayments.where('orderId').equals(orderId).toArray()
    return n2(rows.reduce((a, r) => a + (r.amount ?? 0), 0))
  },
}

export type SupplierPaymentService = typeof supplierPaymentService