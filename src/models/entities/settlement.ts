// 结算台账（送审—审定—结算三段式）—— 对应服务端 settlements 资源
import type { BaseEntity } from './base'

export type SettlementType = '收入结算' | '采购结算' | '分包结算' | '维保结算'
export type SettlementStatus = '送审' | '已审定' | '已结算'

export const SETTLEMENT_TYPES: SettlementType[] = ['收入结算', '采购结算', '分包结算', '维保结算']
export const SETTLEMENT_STATUS: SettlementStatus[] = ['送审', '已审定', '已结算']

export interface Settlement extends BaseEntity {
  acceptanceId?: string
  bomItemId?: string
  pointQty?: number
  pointPrice?: number
  projectId: string
  /** 结算类型：收入 / 采购 / 分包 / 维保 */
  type: SettlementType
  /** 结算对象（甲方 / 供应商 / 分包班组 / 维保客户） */
  counterparty: string
  /** 期次，例如 2026-11 期 */
  period: string
  /** 送审金额 */
  submittedAmount: number
  /** 审定金额（未审定时为 0） */
  approvedAmount: number
  status: SettlementStatus
  date: string
  remark?: string
}