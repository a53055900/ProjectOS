import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import { uid } from '@/utils'
import type { Survey, Task } from '@/models'

const repo = createRepository<Survey>(db.surveys, 'svy')

export const surveyService = {
  ...repo,

  async byProject(projectId: string): Promise<Survey[]> {
    return db.surveys.where('projectId').equals(projectId).toArray()
  },

  /**
   * 勘察完成 → 一键生成「施工准备」：
   * 1) 初步材料清单 → 项目 BOM（材料类），施工采购直接基于勘察预算，无需重复录入
   * 2) 生成施工准备任务（方案 / 采购 / 进场），任务进入甘特图与进度计算
   * 勘察数据直接驱动后续模块，满足「一次录入、多处使用」。
   */
  async generatePlan(projectId: string, surveyId: string): Promise<{ bom: number; tasks: number }> {
    const [survey, project] = await Promise.all([db.surveys.get(surveyId), db.projects.get(projectId)])
    if (!survey) throw new Error('勘察记录不存在')
    if (!project) throw new Error('项目不存在')
    if (survey.generated) throw new Error('已生成过施工准备，请勿重复生成')

    const now = new Date().toISOString()
    const ownerId = project.ownerId

    const bomItems = survey.materials.map((m) => ({
      id: `bom_${uid('bom')}`,
      projectId,
      kind: 'material' as const,
      name: m.name,
      spec: m.spec,
      unit: m.unit,
      planQty: m.qty,
      planPrice: m.estimatePrice,
      arrivedQty: 0,
      installedQty: 0,
      debuggedQty: 0,
      acceptedQty: 0,
      critical: false,
      createdAt: now,
      updatedAt: now,
    }))

    const prep: { name: string; days: number; desc: string }[] = [
      { name: '施工方案编制与交底', days: 3, desc: '依据勘察结果编制施工方案，组织设计交底' },
      { name: '材料采购与进场报验', days: 7, desc: '按初步材料清单采购，进场前完成报验' },
      { name: '施工前现场准备', days: 2, desc: '脚手架、临时用电、安全交底等进场准备' },
    ]
    const base = new Date(survey.date || project.startDate).getTime()
    const tasks: Task[] = prep.map((p, i) => {
      const s = new Date(base + i * p.days * 86400000).toISOString().slice(0, 10)
      const e = new Date(base + (i + 1) * p.days * 86400000).toISOString().slice(0, 10)
      return {
        id: `task_${uid('task')}`,
        projectId,
        name: p.name,
        ownerId,
        memberIds: [],
        startDate: s,
        dueDate: e,
        actualEndDate: undefined,
        status: 'todo',
        progress: 0,
        priority: 'medium',
        description: p.desc,
        order: i,
        kind: 'normal',
        createdAt: now,
        updatedAt: now,
      }
    })

    await db.transaction('rw', db.bomItems, db.tasks, async () => {
      if (bomItems.length) await db.bomItems.bulkPut(bomItems)
      if (tasks.length) await db.tasks.bulkPut(tasks)
    })
    await repo.update(surveyId, { generated: true, updatedAt: now })
    await dispatch({ type: 'project:recalc', projectId })
    return { bom: bomItems.length, tasks: tasks.length }
  },
}
