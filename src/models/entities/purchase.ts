// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 采购（P1-2） ============================== */

export type PurchaseStatus = 'draft' | 'pending' | 'approved' | 'ordered' | 'partial' | 'received' | 'canceled'

export interface PurchaseOrder extends BaseEntity {
  code: string
  projectId: string
  supplierId?: string
  supplierName: string
  status: PurchaseStatus
  orderDate: string
  /** 要求到货日 */
  expectDate?: string
  /** 订单总金额（由明细汇总） */
  amount: number
  pointSource?: string
  applicantId?: string
  approver?: string
  approvedAt?: string
  remark?: string
}

export interface PurchaseOrderItem extends BaseEntity {
  orderId: string
  /** BOM 条目（有则回写 BOM 到货数量） */
  bomItemId?: string
  /** 关联物料（材料类） */
  materialId?: string
  name: string
  spec?: string
  unit: string
  quantity: number
  /** 已到货数量 */
  receivedQty: number
  unitPrice: number
  remark?: string
}
