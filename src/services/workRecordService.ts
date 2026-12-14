import { db } from '@/database'
import { createRepository } from './base'
import type { Risk, WorkRecord } from '@/models'
import { cmpText } from '@/utils/sort'

const recRepo = createRepository<WorkRecord>(db.workRecords, 'wrec')
const riskRepo = createRepository<Risk>(db.risks, 'rsk')

/** 隐蔽工程 / 调试 / 培训 / 安全交底 / 巡检（P1-17） */
export const workRecordService = {
  ...recRepo,

  async byProject(projectId: string, type?: WorkRecord['type']): Promise<WorkRecord[]> {
    const list = await db.workRecords.where('projectId').equals(projectId).toArray()
    return (type ? list.filter((r) => r.type === type) : list).sort((a, b) => cmpText(b.date, a.date))
  },
}

/** 风险台账（P1-5） */
export const riskService = {
  ...riskRepo,

  async byProject(projectId: string): Promise<Risk[]> {
    const list = await db.risks.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.foundAt, a.foundAt))
  },

  async close(id: string): Promise<void> {
    await riskRepo.update(id, { status: 'closed', closedAt: new Date().toISOString().slice(0, 10) })
  },

  /** 从预警自动生成风险条目（避免重复） */
  async upsertFromAlert(input: {
    projectId: string
    title: string
    category: Risk['category']
    level: Risk['level']
    measure?: string
  }): Promise<void> {
    const list = await this.byProject(input.projectId)
    if (list.some((r) => r.title === input.title && r.status !== 'closed')) return
    await riskRepo.create({
      projectId: input.projectId,
      title: input.title,
      category: input.category,
      level: input.level,
      status: 'open',
      foundAt: new Date().toISOString().slice(0, 10),
      measure: input.measure,
    })
  },
}
