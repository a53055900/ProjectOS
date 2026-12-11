// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 风险台账（P1-5） ============================== */

export type RiskLevel = 'low' | 'medium' | 'high' | 'severe'
export type RiskStatus = 'open' | 'mitigating' | 'closed'

export interface Risk extends BaseEntity {
  projectId: string
  title: string
  /** 风险分类 */
  category: 'schedule' | 'cost' | 'quality' | 'safety' | 'contract' | 'other'
  level: RiskLevel
  status: RiskStatus
  ownerId?: string
  foundAt: string
  /** 应对措施 */
  measure?: string
  dueDate?: string
  closedAt?: string
  description?: string
}
