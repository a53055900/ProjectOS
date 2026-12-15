// 供应商往来：只记录「付了多少」，不做复式记账。采购入库 ≠ 已付款，两者分开记。
import type { BaseEntity } from './base'

export type SupplierPayMethod = 'transfer' | 'cash' | 'check' | 'offset' | 'other'

export const SUPPLIER_PAY_METHODS: Array<{ value: SupplierPayMethod; label: string }> = [
  { value: 'transfer', label: '对公转账' },
  { value: 'cash', label: '现金' },
  { value: 'check', label: '承兑/支票' },
  { value: 'offset', label: '抵扣（以工抵料）' },
  { value: 'other', label: '其他' },
]

export interface SupplierPayment extends BaseEntity {
  supplierId?: string
  supplierName: string
  /** 关联采购单（可空：先付款后补单，或按季度合并付款） */
  orderId?: string
  orderCode?: string
  projectId?: string
  amount: number
  payDate: string
  method: SupplierPayMethod
  /** 付款凭证图片 id（走 blob 存储） */
  voucherId?: string
  operator?: string
  remark?: string
}