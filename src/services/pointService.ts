import { db } from '@/database'
import { createRepository } from './base'
import { cmpText } from '@/utils/sort'
import { POINT_SYSTEM_LABEL, type PointSystem, type ProjectPoint } from '@/models'

const repo = createRepository<ProjectPoint>(db.points, 'pt')

export interface PointSummaryRow {
  system: PointSystem
  label: string
  count: number
  quantity: number
  cableLength: number
}

export const pointService = {
  ...repo,

  async byProject(projectId: string): Promise<ProjectPoint[]> {
    const list = await db.points.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(a.system, b.system) || cmpText(a.code ?? '', b.code ?? ''))
  },

  async bySurvey(surveyId: string): Promise<ProjectPoint[]> {
    const list = await db.points.where('surveyId').equals(surveyId).toArray()
    return list.sort((a, b) => cmpText(a.system, b.system) || cmpText(a.code ?? '', b.code ?? ''))
  },

  /** 按系统汇总：条数、点位数量、预估线长 */
  async summary(projectId: string): Promise<PointSummaryRow[]> {
    const list = await this.byProject(projectId)
    const map = new Map<PointSystem, PointSummaryRow>()
    for (const p of list) {
      const row = map.get(p.system) ?? { system: p.system, label: POINT_SYSTEM_LABEL[p.system] ?? p.system, count: 0, quantity: 0, cableLength: 0 }
      row.count += 1
      row.quantity += Number(p.quantity) || 0
      row.cableLength += Number(p.cableLength) || 0
      map.set(p.system, row)
    }
    return [...map.values()].sort((a, b) => b.quantity - a.quantity)
  },

  /** 批量替换某次勘察的点位（保存勘察时一次性落库） */
  async replaceForSurvey(projectId: string, surveyId: string, rows: ProjectPoint[]): Promise<void> {
    const now = new Date().toISOString()
    const exist = await this.bySurvey(surveyId)
    const keep = new Set(rows.map((r) => r.id))
    const removed = exist.filter((e) => !keep.has(e.id))
    if (removed.length) await db.points.bulkDelete(removed.map((r) => r.id))
    if (rows.length) {
      await db.points.bulkPut(
        rows.map((r) => ({ ...r, projectId, surveyId, updatedAt: now, createdAt: r.createdAt || now })),
      )
    }
  },

  /** 把点位数量写回勘察记录，列表与总览不用再自己算 */
  async totalQuantity(projectId: string): Promise<number> {
    const rows = await this.summary(projectId)
    return rows.reduce((a, r) => a + r.quantity, 0)
  },
}