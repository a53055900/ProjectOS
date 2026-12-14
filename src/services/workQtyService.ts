import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import { TODAY } from '@/utils'
import type { WorkQuantity } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<WorkQuantity>(db.workQty, 'wq')

/**
 * 施工量（P0-9）
 * 「张三 8 小时装了 20 台摄像机」这个 20 台就是这里的一条记录。
 * 保存后自动回写 BOM 已安装数量 → 四率 → 项目进度，不需要任何人再填第二遍。
 */
export const workQtyService = {
  ...repo,

  async byProject(projectId: string): Promise<WorkQuantity[]> {
    const list = await db.workQty.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.date, a.date))
  },

  async byReport(reportId: string): Promise<WorkQuantity[]> {
    return db.workQty.where('reportId').equals(reportId).toArray()
  },

  async create(data: Omit<WorkQuantity, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<WorkQuantity> {
    const rec = await repo.create(data)
    if (rec.projectId) await dispatch({ type: 'bom:recalc', projectId: rec.projectId })
    return rec
  },

  async update(id: string, patch: Partial<WorkQuantity>): Promise<void> {
    await repo.update(id, patch)
    const rec = await repo.get(id)
    if (rec?.projectId) await dispatch({ type: 'bom:recalc', projectId: rec.projectId })
  },

  async remove(id: string): Promise<void> {
    const old = await repo.get(id)
    await repo.remove(id)
    if (old?.projectId) await dispatch({ type: 'bom:recalc', projectId: old.projectId })
  },

  /**
   * 日报保存时整体替换该日报下的施工量行。
   * 幂等：先删旧行再写新行，BOM 由 recalcBom 重新汇总，不会重复累加。
   */
  async replaceForReport(reportId: string, rows: Partial<WorkQuantity>[]): Promise<void> {
    const old = await this.byReport(reportId)
    if (old.length) await db.workQty.bulkDelete(old.map((r) => r.id))
    let projectId = ''
    for (const r of rows) {
      if (!r.target || !((r.quantity ?? 0) > 0)) continue
      const rec = await repo.create({
        projectId: r.projectId ?? '',
        reportId,
        employeeId: r.employeeId ?? '',
        date: r.date ?? TODAY(),
        bomItemId: r.bomItemId,
        target: r.target,
        unit: r.unit ?? '台',
        quantity: Number(r.quantity ?? 0),
        taskId: r.taskId,
        location: r.location,
        remark: r.remark,
      })
      projectId = rec.projectId
    }
    if (projectId) await dispatch({ type: 'bom:recalc', projectId })
  },

  /** 按 BOM 条目汇总某项目已完成的施工量 */
  async sumByBom(projectId: string): Promise<Map<string, number>> {
    const list = await this.byProject(projectId)
    const m = new Map<string, number>()
    for (const r of list) {
      if (!r.bomItemId) continue
      m.set(r.bomItemId, (m.get(r.bomItemId) ?? 0) + r.quantity)
    }
    return m
  },
}
