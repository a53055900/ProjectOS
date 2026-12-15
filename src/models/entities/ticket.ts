// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
import type { BaseEntity } from './base'

/* ============================== 售后 ============================== */

export type TicketStatus = 'open' | 'processing' | 'done' | 'closed'

export interface ServiceTicket extends BaseEntity {
  replacementId?: string
  verification?: string
  serviceLog?: {at:string; actor:string; text:string}[]
  code: string
  projectId: string
  contactId?: string
  customerName: string
  problem: string
  deviceId?: string
  handlerId?: string
  handleAt?: string
  result?: string
  materials?: string
  /** 维修费用 */
  cost: number
  status: TicketStatus
  reportedAt: string
  attachmentIds: string[]
}
