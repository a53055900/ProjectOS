// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'
import type { Priority } from './task'

/* ============================== 问题 ============================== */

export type IssueStatus = 'open' | 'processing' | 'verifying' | 'closed'

export interface Issue extends BaseEntity {
  title: string
  projectId: string
  finderId: string
  ownerId?: string
  priority: Priority
  status: IssueStatus
  foundAt: string
  description: string
  solution?: string
  solvedAt?: string
  photoIds: string[]
  attachmentIds: string[]
  taskId?: string
  category?: string
  /* ---- P0-8 整改闭环 ---- */
  /** 整改期限（逾期统计与预警的基准） */
  dueDate?: string
  /** 关闭时间 */
  closedAt?: string
  /** 复核人 */
  verifierId?: string
  /** 复核结论 */
  verifyResult?: string
  /** 整改花费（元） */
  rectifyCost?: number
}
