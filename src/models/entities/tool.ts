// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 工具 ============================== */

export type ToolStatus = 'available' | 'borrowed' | 'repair' | 'scrapped'

export interface Tool extends BaseEntity {
  code: string
  name: string
  brand?: string
  model?: string
  category: string
  purchaseDate: string
  price: number
  status: ToolStatus
  keeperId?: string
  location?: string
  remark?: string
}

export interface ToolLoan extends BaseEntity {
  toolId: string
  employeeId: string
  projectId?: string
  borrowAt: string
  expectReturnAt: string
  actualReturnAt?: string
  status: 'borrowed' | 'returned' | 'overdue'
  remark?: string
}
