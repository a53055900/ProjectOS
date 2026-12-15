// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 施工量（P0-9） ============================== */

export interface WorkQuantity extends BaseEntity {
  projectId: string
  /** 来源日报 id */
  reportId?: string
  employeeId: string
  date: string
  /** 关联 BOM 条目（有则回写安装数量） */
  bomItemId?: string
  /** 施工对象名称，如「摄像机」 */
  target: string
  unit: string
  quantity: number
  taskId?: string
  location?: string
  remark?: string
}
