import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import type { Acceptance } from '@/models'
import { cmpText } from '@/utils/sort'

const accRepo = createRepository<Acceptance>(db.acceptances, 'acc')

export const acceptanceService = {
  ...accRepo,

  /** 甲方验收通过时自动将项目置为「已完工」 */
  async create(data: Omit<Acceptance, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<Acceptance> {
    const rec = await accRepo.create(data)
    if (rec.type === 'client' && rec.result === 'pass') {
      await dispatch({ type: 'acceptance:passed', acceptanceId: rec.id })
    }
    return rec
  },

  async update(id: string, patch: Partial<Acceptance>): Promise<void> {
    await accRepo.update(id, patch)
    const cur = await accRepo.get(id)
    if (cur?.type === 'client' && cur.result === 'pass') {
      await dispatch({ type: 'acceptance:passed', acceptanceId: id })
    }
  },

  async byProject(projectId: string): Promise<Acceptance[]> {
    const list = await db.acceptances.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.date, a.date))
  },
  /** 待验收项目（状态为 accepting 且尚无通过的甲方验收） */
  async pending() {
    const [projects, accs] = await Promise.all([db.projects.toArray(), db.acceptances.toArray()])
    return projects.filter((p) => {
      if (p.status !== 'accepting') return false
      return !accs.some((a) => a.projectId === p.id && a.type === 'client' && a.result === 'pass')
    })
  },
}

/** 售后工单服务已拆分到独立模块，此处再导出保持旧引用可用 */
export { ticketService } from './ticketService'
