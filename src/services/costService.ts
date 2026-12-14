import { db } from '@/database'
import { createRepository } from './base'
import { n2 } from '@/utils'
import type { CostCategory, ProjectCost } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<ProjectCost>(db.costs, 'cost')

export interface CostSummary {
  byCategory: Record<CostCategory, number>
  total: number
  income: number
  profit: number
  margin: number
}

export const costService = {
  ...repo,

  async byProject(projectId: string): Promise<ProjectCost[]> {
    const list = await db.costs.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.date, a.date))
  },

  /** 项目成本汇总 + 毛利 / 毛利率 */
  async summary(projectId: string): Promise<CostSummary> {
    const [costs, project] = await Promise.all([this.byProject(projectId), db.projects.get(projectId)])
    const byCategory = costs.reduce(
      (acc, c) => {
        acc[c.category] = (acc[c.category] ?? 0) + c.amount
        return acc
      },
      {} as Record<CostCategory, number>,
    )
    const total = Object.values(byCategory).reduce((a, b) => a + b, 0)
    const income = project?.contractAmount ?? 0
    const profit = income - total
    return {
      byCategory,
      total: n2(total),
      income,
      profit: n2(profit),
      margin: income ? n2((profit / income) * 100) : 0,
    }
  },

  /** 全部项目利润排行 */
  async profitRanking() {
    const [projects, costs] = await Promise.all([db.projects.toArray(), db.costs.toArray()])
    return projects
      .map((p) => {
        const total = costs.filter((c) => c.projectId === p.id).reduce((a, c) => a + c.amount, 0)
        const profit = p.contractAmount - total
        return {
          id: p.id,
          name: p.name,
          income: p.contractAmount,
          cost: n2(total),
          profit: n2(profit),
          margin: p.contractAmount ? n2((profit / p.contractAmount) * 100) : 0,
        }
      })
      .sort((a, b) => b.profit - a.profit)
  },
}
