// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 联系人 ============================== */

export type ContactCategory = 'owner' | 'supplier' | 'vendor' | 'contractor' | 'subcontract' | 'isp' | 'other'

export interface Contact extends BaseEntity {
  name: string
  category: ContactCategory
  company?: string
  position?: string
  phone: string
  email?: string
  wechat?: string
  projectIds: string[]
  remark?: string
}
