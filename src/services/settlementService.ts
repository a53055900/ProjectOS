import { db } from '@/database'
import { createRepository } from './base'
import { n2 } from '@/utils'
import type { Settlement, SettlementStatus, SettlementType } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<Settlement>(db.settlements, 'st')

export interface SettlementSummary {
  /** 送审合计 */
  submitted: number
  /** 审定合计 */
  approved: number
  /** 核减合计（送审 − 审定，仅统计已审定/已结算） */
  reduced: number
  /** 未审定差：仍在送审状态的金额 */
  pending: number
  /** 已结算金额 */
  settled: number
  byType: { type: SettlementType; submitted: number; approved: number; count: number }[]
  byStatus: { status: SettlementStatus; count: number; amount: number }[]
}

export const settlementService = {
  ...repo,

  async byProject(projectId: string): Promise<Settlement[]> {
    const list = await db.settlements.toArray()
    return list
      .filter((s) => !projectId || s.projectId === projectId)
      .sort((a, b) => cmpText(b.date, a.date))
  },

  /** 台账汇总：按类型三段式统计，用于页面顶部指标与核减核对 */
  async summary(projectId: string): Promise<SettlementSummary> {
    const rows = await this.byProject(projectId)
    const types: SettlementType[] = ['收入结算', '采购结算', '分包结算', '维保结算']
    const statuses: SettlementStatus[] = ['送审', '已审定', '已结算']

    const byType = types.map((type) => {
      const group = rows.filter((r) => r.type === type)
      return {
        type,
        submitted: n2(group.reduce((a, r) => a + r.submittedAmount, 0)),
        approved: n2(group.filter(r => r.status !== '送审').reduce((a, r) => a + r.approvedAmount, 0)),
        count: group.length,
      }
    })

    const byStatus = statuses.map((status) => {
      const group = rows.filter((r) => r.status === status)
      return {
        status,
        count: group.length,
        amount: n2(group.reduce((a, r) => a + (r.status === '送审' ? r.submittedAmount : r.approvedAmount), 0)),
      }
    })

    const audited = rows.filter((r) => r.status !== '送审')
    const submitted = n2(rows.reduce((a, r) => a + r.submittedAmount, 0))
    const approved = n2(audited.reduce((a, r) => a + r.approvedAmount, 0))
    return {
      submitted,
      approved,
      reduced: n2(audited.reduce((a, r) => a + Math.max(0, r.submittedAmount - r.approvedAmount), 0)),
      pending: n2(rows.filter((r) => r.status === '送审').reduce((a, r) => a + r.submittedAmount, 0)),
      settled: n2(rows.filter((r) => r.status === '已结算').reduce((a, r) => a + r.approvedAmount, 0)),
      byType,
      byStatus,
    }
  },
}