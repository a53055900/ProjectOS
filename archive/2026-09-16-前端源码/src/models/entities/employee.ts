// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 员工 ============================== */

export type EmployeeStatus = 'active' | 'leave' | 'off'

export interface Employee extends BaseEntity {
  name: string
  code: string
  department: string
  position: string
  phone: string
  /** 技术方向 */
  skill: string
  hireDate: string
  status: EmployeeStatus
  /** 小时工资（元），用于人工成本核算 */
  hourRate: number
  /** 项目参与记录（项目 id） */
  projectIds: string[]
  avatarHue: number
  remark?: string
}
