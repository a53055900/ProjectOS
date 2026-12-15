// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 验收 ============================== */

export type AcceptanceType = 'internal' | 'client'
export type AcceptanceResult = 'pass' | 'conditional' | 'fail'

export interface Acceptance extends BaseEntity {
  bomItemId?: string
  pointQty?: number
  projectId: string
  type: AcceptanceType
  date: string
  memberIds: string[]
  result: AcceptanceResult
  /** 整改问题 */
  rectifications: string[]
  opinion?: string
  photoIds: string[]
  attachmentIds: string[]
}
