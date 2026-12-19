import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/database'
import { supplierPaymentService } from './supplierPaymentService'
import type { PurchaseOrder, StockDoc, SupplierPayment } from '@/models'

/**
 * 采购应付与账龄同口径（95+ 方案 B3）
 *
 * 历史 bug：账龄不扣采购退货抵款，采购 1000、退货 100、已付 600 时，
 * 应付页显示 300，账龄却显示 400，两张表对不上。
 */

const base = { createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }
const SUP = { supplierId: 'sup_1', supplierName: '海康代理' }

function order(patch: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    ...base,
    id: 'po_1',
    code: 'CG-001',
    projectId: 'prj_a',
    ...SUP,
    status: 'received',
    orderDate: '2026-11-01',
    amount: 1000,
    ...patch,
  } as PurchaseOrder
}

function returnDoc(patch: Partial<StockDoc> = {}): StockDoc {
  return {
    ...base,
    id: 'sd_ret',
    code: 'CK-009',
    kind: 'out',
    txType: 'return-supplier',
    sourceType: 'purchase',
    sourceId: 'po_1',
    ...SUP,
    toWhere: 'SUPPLIER',
    purpose: '采购退货抵款',
    date: '2026-11-10',
    operator: '仓管',
    amount: 100,
    lines: [],
    ...patch,
  } as StockDoc
}

function pay(patch: Partial<SupplierPayment> = {}): SupplierPayment {
  return {
    ...base,
    id: 'spay_1',
    ...SUP,
    orderId: 'po_1',
    payDate: '2026-11-20',
    amount: 600,
    method: '银行转账',
    voucher: 'LS-1',
    ...patch,
  } as SupplierPayment
}

describe('供应商应付与账龄', () => {
  beforeEach(async () => {
    await db.orders.clear()
    await db.stockDocs.clear()
    await db.supplierPayments.clear()
  })

  it('采购 1000、退货抵 100、已付 600：应付与账龄都是 300', async () => {
    await db.orders.add(order())
    await db.stockDocs.add(returnDoc())
    await db.supplierPayments.add(pay())

    const [payable] = await supplierPaymentService.payables()
    const [aging] = await supplierPaymentService.aging()

    expect(payable!.unpaidAmount).toBe(300)
    expect(aging!.unpaid).toBe(300)
  })

  it('退货作废后两表都回到 400', async () => {
    await db.orders.add(order())
    await db.stockDocs.add(returnDoc({ voidedAt: '2026-11-11T00:00:00.000Z' }))
    await db.supplierPayments.add(pay())

    expect((await supplierPaymentService.payables())[0]!.unpaidAmount).toBe(400)
    expect((await supplierPaymentService.aging())[0]!.unpaid).toBe(400)
  })

  it('退货抵款不超过原单金额，应付不会算成负数', async () => {
    await db.orders.add(order({ amount: 100 }))
    await db.stockDocs.add(returnDoc({ amount: 300 }))
    await db.supplierPayments.add(pay({ amount: 0 }))

    expect((await supplierPaymentService.payables())[0]!.unpaidAmount).toBe(0)
    expect((await supplierPaymentService.aging())[0]!.unpaid).toBe(0)
  })

  it('草稿单与已作废订单不形成欠款', async () => {
    await db.orders.add(order({ id: 'po_d', code: 'CG-D', status: 'draft' }))
    await db.orders.add(order({ id: 'po_c', code: 'CG-C', status: 'canceled' }))
    expect(await supplierPaymentService.payables()).toHaveLength(0)
    expect(await supplierPaymentService.aging()).toHaveLength(0)
  })
})