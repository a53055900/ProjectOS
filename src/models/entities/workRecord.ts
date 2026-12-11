// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 施工记录（P1-17 隐蔽/调试/培训） ============================== */

export type WorkRecordType = 'hidden' | 'debug' | 'training' | 'safety' | 'inspection'

export interface WorkRecord extends BaseEntity {
  projectId: string
  type: WorkRecordType
  title: string
  date: string
  location?: string
  /** 参与人员 */
  memberIds: string[]
  content: string
  /** 结论 / 验收意见 */
  conclusion?: string
  photoIds: string[]
  attachmentIds: string[]
}
