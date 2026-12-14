import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import type { ProjectDelay } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<ProjectDelay>(db.delays, 'dly')

export const delayService = {
  ...repo,

  /** 审批通过时回写项目计划完成日（规则：delay:approved） */
  async create(data: Omit<ProjectDelay, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<ProjectDelay> {
    const rec = await repo.create(data)
    if (rec.status === 'approved') await dispatch({ type: 'delay:approved', delayId: rec.id })
    return rec
  },

  async update(id: string, patch: Partial<ProjectDelay>): Promise<void> {
    await repo.update(id, patch)
    const cur = await repo.get(id)
    if (cur?.status === 'approved') await dispatch({ type: 'delay:approved', delayId: id })
  },

  async approve(id: string, approver: string, note?: string): Promise<void> {
    await this.update(id, {
      status: 'approved',
      approver,
      approveNote: note,
      approvedAt: new Date().toISOString(),
    })
  },

  async reject(id: string, approver: string, note?: string): Promise<void> {
    await this.update(id, { status: 'rejected', approver, approveNote: note })
  },

  async byProject(projectId: string): Promise<ProjectDelay[]> {
    const list = await db.delays.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.createdAt, a.createdAt))
  },

  async summary(projectId: string) {
    const list = await this.byProject(projectId)
    const approved = list.filter((d) => d.status === 'approved')
    return {
      count: list.length,
      pending: list.filter((d) => d.status === 'pending').length,
      approvedDays: approved.reduce((a, d) => a + d.days, 0),
    }
  },
}
