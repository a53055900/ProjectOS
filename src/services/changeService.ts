import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import type { ProjectChange } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<ProjectChange>(db.changes, 'chg')

export const changeService = {
  ...repo,

  /** 状态变为 approved 时回写项目金额/工期/成本（P1-3） */
  async create(data: Omit<ProjectChange, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<ProjectChange> {
    const rec = await repo.create(data)
    if (rec.status === 'approved') await dispatch({ type: 'change:approved', changeId: rec.id })
    return rec
  },

  async update(id: string, patch: Partial<ProjectChange>): Promise<void> {
    const before=await repo.get(id)
    if(before?.bomItemId || before?.status==='approved') throw new Error('已批准或关联点位的变更请通过新变更调整')
    await repo.update(id, patch)
    const cur = await repo.get(id)
    if (cur?.status === 'approved') await dispatch({ type: 'change:approved', changeId: id })
  },

  async approve(id: string, approver: string): Promise<void> {
    await this.update(id, { status: 'approved', approver })
  },

  async byProject(projectId: string): Promise<ProjectChange[]> {
    const list = await db.changes.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.date, a.date))
  },

  async summary(projectId: string) {
    const list = await this.byProject(projectId)
    const approved = list.filter((c) => c.status === 'approved')
    return {
      count: list.length,
      pending: list.filter((c) => c.status === 'pending').length,
      amount: approved.reduce((a, c) => a + c.amountImpact, 0),
      days: approved.reduce((a, c) => a + c.daysImpact, 0),
    }
  },
}
