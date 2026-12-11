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
  /** 头像图片（blob id，见 database/blob.ts）；空则回退到首字母 + 色相 */
  avatarFileId?: string
  /** 联系邮箱（选填） */
  email?: string
  /** 紧急联系人（姓名 / 关系），现场出事第一时间联系的人 */
  emergencyContact?: string
  /** 紧急联系电话 */
  emergencyPhone?: string
  /** 主要证书名称，如 高压电工证 */
  certName?: string
  /** 证书到期日 YYYY-MM-DD，用于到期提醒 */
  certExpiry?: string
}
