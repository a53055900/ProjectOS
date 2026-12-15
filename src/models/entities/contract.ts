// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 合同 / 回款（P1-1） ============================== */

export type ContractStatus = 'draft' | 'signed' | 'executing' | 'settled' | 'terminated'

export interface Contract extends BaseEntity {
  projectId: string
  code: string
  name: string
  /** 甲方（优先取客户实体） */
  customerId?: string
  customerName: string
  amount: number
  /** 签订日期 */
  signDate: string
  startDate?: string
  endDate?: string
  status: ContractStatus
  /** 付款方式说明 */
  paymentTerms?: string
  /** 质保期（月） */
  warrantyMonths?: number
  attachmentIds: string[]
  remark?: string
}

export type PaymentKind = 'advance' | 'progress' | 'final' | 'warranty' | 'other'

export interface Payment extends BaseEntity {
  contractId: string
  projectId: string
  kind: PaymentKind
  /** 应收金额 */
  amount: number
  /** 已收金额 */
  received: number
  /** 计划收款日 */
  planDate: string
  /** 实际收款日 */
  receivedAt?: string
  receipts?: Array<{ id: string; amount: number; date: string; legacy?: boolean }>
  invoiceNo?: string
  remark?: string
}
