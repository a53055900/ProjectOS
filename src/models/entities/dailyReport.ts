// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 日报 ============================== */

export interface DailyReport extends BaseEntity {
  projectId: string
  employeeId: string
  date: string
  location: string
  content: string
  /** 完成的任务 id */
  taskIds: string[]
  startTime: string
  endTime: string
  hours: number
  problems?: string
  planTomorrow?: string
  photoIds: string[]
  weather?: string
}
