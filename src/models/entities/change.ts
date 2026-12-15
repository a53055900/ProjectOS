// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 变更 ============================== */

export type ChangeType = 'quantity' | 'device' | 'tech' | 'construction' | 'schedule' | 'cost'
export type ChangeStatus = 'pending' | 'approved' | 'rejected'

export interface ProjectChange extends BaseEntity {
  bomItemId?: string
  baseQty?: number
  qtyDelta?: number
  projectId: string
  type: ChangeType
  title: string
  before: string
  after: string
  reason: string
  /** 金额影响（元，可为负） */
  amountImpact: number
  /** 工期影响（天，可为负） */
  daysImpact: number
  applicantId: string
  approver?: string
  status: ChangeStatus
  date: string
  attachmentIds: string[]
}
