// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 进度调整留痕（P0-6） ============================== */

export interface ProgressLog extends BaseEntity {
  projectId: string
  /** 自动计算值 */
  autoValue: number
  /** 人工调整值 */
  manualValue?: number
  reason?: string
  operatorId?: string
  operatorName?: string
  at: string
}
