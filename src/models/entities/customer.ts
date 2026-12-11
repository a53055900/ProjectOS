// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 客户（P1-13） ============================== */

export interface Customer extends BaseEntity {
  name: string
  /** 统一社会信用代码 */
  taxNo?: string
  industry?: string
  address?: string
  /** 主联系人（Contact id） */
  contactIds: string[]
  ownerId?: string
  remark?: string
}
