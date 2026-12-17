import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import type { ProjectDelay } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<ProjectDelay>(db.delays, 'dly')

/** 两个日期相差的自然日（b - a），解析失败返回 0 */
export function dayGap(a: string, b: string): number {
  const ta = new Date(`${a}T00:00:00`).getTime()
  const tb = new Date(`${b}T00:00:00`).getTime()
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 0
  return Math.round((tb - ta) / 86400000)
}

/** 延期合法性：延期至必须晚于原计划完成日，否则直接拒绝，不再静默算 0 天 */
export function assertDelayDates(planEndDate: string, expectEndDate: string): number {
  if (!planEndDate) throw new Error('项目还没有计划完成日，请先在项目概况里填写')
  if (!expectEndDate) throw new Error('请选择延期至的日期')
  const days = dayGap(planEndDate, expectEndDate)
  if (days <= 0) throw new Error(`延期至必须晚于当前计划完成日（${planEndDate}），否则不叫延期`)
  return days
}

export const delayService = {
  ...repo,

  /** 审批通过时回写项目计划完成日（规则：delay:approved） */
  async create(data: Omit<ProjectDelay, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<ProjectDelay> {
    const days = assertDelayDates(data.planEndDate, data.expectEndDate)
    const rec = await repo.create({ ...data, days })
    if (rec.status === 'approved') await dispatch({ type: 'delay:approved', delayId: rec.id })
    return rec
  },

  async update(id: string, patch: Partial<ProjectDelay>): Promise<void> {
    const cur = await repo.get(id)
    if (cur && (patch.planEndDate || patch.expectEndDate)) {
      const days = assertDelayDates(patch.planEndDate ?? cur.planEndDate, patch.expectEndDate ?? cur.expectEndDate)
      patch = { ...patch, days }
    }
    await repo.update(id, patch)
    const next = await repo.get(id)
    if (next?.status === 'approved') await dispatch({ type: 'delay:approved', delayId: id })
    if (next?.status === 'revoked') await dispatch({ type: 'delay:revoked', delayId: id })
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

  /** 作废已批准的延期：项目计划回退（由规则 delay:revoked 处理） */
  async revoke(id: string, note?: string): Promise<void> {
    await this.update(id, { status: 'revoked', revokeNote: note, revokedAt: new Date().toISOString() })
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