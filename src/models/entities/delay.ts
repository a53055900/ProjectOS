// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 延期 ============================== */

/** 延期原因分类 */
export type DelayReason =
  | 'customer' // 客户原因
  | 'material' // 材料原因
  | 'construction' // 施工原因
  | 'weather' // 天气原因
  | 'power' // 供电 / 网络原因
  | 'design' // 设计 / 变更原因
  | 'coordination' // 协调原因
  | 'other' // 其他原因

/** 责任类型 */
export type DelayResponsible = 'client' | 'ours' | 'thirdparty'

/** 延期审批状态 */
export type DelayStatus = 'pending' | 'approved' | 'rejected' | 'revoked'

/** 项目延期台账：弱电项目最常见的索赔 / 追责依据 */
export interface ProjectDelay extends BaseEntity {
  projectId: string
  /** 原计划完成日期（快照，便于追溯） */
  planEndDate: string
  /** 申请延期至（新的预计完成日期） */
  expectEndDate: string
  /** 延期天数（自动 = expectEndDate - planEndDate） */
  days: number
  /** 延期原因分类 */
  reason: DelayReason
  /** 责任类型 */
  responsible: DelayResponsible
  /** 延期说明 */
  description?: string
  /** 申请人（员工 id） */
  applicantId?: string
  /** 申请人姓名（冗余，便于列表展示） */
  applicantName?: string
  status: DelayStatus
  /** 审批人 */
  approver?: string
  /** 审批时间 */
  approvedAt?: string
  /** 审批意见 */
  approveNote?: string
  /** 作废时间（已批准的延期被撤销时记录，项目日期回退） */
  revokedAt?: string
  /** 作废原因 */
  revokeNote?: string
  attachmentIds: string[]
}
