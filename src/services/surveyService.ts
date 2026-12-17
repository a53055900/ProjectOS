import { db } from '@/database'
import { createRepository } from './base'
import { pointService } from './pointService'
import { bomKey } from './bomIO'
import { dispatch } from '@/automation/engine'
import { uid } from '@/utils'
import { POINT_SYSTEM_LABEL, type BomItem, type ProjectPoint, type Risk, type Survey, type Task } from '@/models'

const repo = createRepository<Survey>(db.surveys, 'svy')

export interface GeneratePlanResult {
  bom: number
  tasks: number
  risks: number
  /** 真正新建的条数（同步模式下没新建的按更新 / 跳过算） */
  created: { bom: number; tasks: number; risks: number }
  skipped: { bom: number; tasks: number }
  points: number
}

export const surveyService = {
  ...repo,

  async byProject(projectId: string): Promise<Survey[]> {
    const list = await db.surveys.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => (a.date < b.date ? 1 : -1))
  },

  /**
   * 勘察 → 施工准备（可重复同步）
   *
   * 一次性灌数据的旧实现有两个硬伤：改完勘察不能回写、点位数量没人消费。
   * 现在按「名称」做幂等：已存在的 BOM 行只更新计划量 / 单价，已存在的任务跳过，
   * 因此可以放心点「重新同步」，不会重复建单，也不会把已到货的实际数抹掉。
   */
  async generatePlan(
    projectId: string,
    surveyId: string,
    opts: { sync?: boolean; makeRisks?: boolean } = {},
  ): Promise<GeneratePlanResult> {
    const [survey, project, points] = await Promise.all([
      db.surveys.get(surveyId),
      db.projects.get(projectId),
      pointService.bySurvey(surveyId),
    ])
    if (!survey) throw new Error('勘察记录不存在')
    if (!project) throw new Error('项目不存在')
    if (survey.generated && !opts.sync) throw new Error('已生成过施工准备，请用「重新同步」增量更新')

    const now = new Date().toISOString()
    const ownerId = project.ownerId

    /* ---------- ① 材料预算 → BOM（按 名称+规格 幂等） ---------- */
    const existBom = await db.bomItems.where('projectId').equals(projectId).toArray()
    const bomMap = new Map(existBom.map((b) => [bomKey(b), b]))
    // 同名兜底：老数据里型号/规格都空的行，按名称认领，避免一键同步就多出一条重复清单
    const byName = new Map<string, BomItem[]>()
    for (const b of existBom) {
      const k = (b.name || '').trim().toLowerCase()
      byName.set(k, [...(byName.get(k) ?? []), b])
    }
    const bomWrites: BomItem[] = []
    let bomCreated = 0
    let bomSkipped = 0
    for (const m of survey.materials ?? []) {
      if (!m.name?.trim()) continue
      const key = bomKey({ name: m.name, model: m.model, spec: m.spec })
      const loose = (byName.get(m.name.trim().toLowerCase()) ?? []).find((b) => !b.model && !b.spec)
      const hit = bomMap.get(key) ?? loose
      if (hit) {
        // 只改计划侧，实际四率保持原样；型号/规格为空时顺手补齐，下次就能精确对上
        bomWrites.push({
          ...hit,
          planQty: m.qty,
          planPrice: m.estimatePrice,
          unit: m.unit || hit.unit,
          model: hit.model || m.model,
          spec: hit.spec || m.spec,
          updatedAt: now,
        })
        bomSkipped += 1
        continue
      }
      bomWrites.push({
        id: uid('bom'),
        projectId,
        kind: 'material',
        name: m.name,
        model: m.model,
        spec: m.spec,
        unit: m.unit || '个',
        planQty: m.qty,
        planPrice: m.estimatePrice,
        arrivedQty: 0,
        installedQty: 0,
        debuggedQty: 0,
        acceptedQty: 0,
        critical: false,
        createdAt: now,
        updatedAt: now,
      } as BomItem)
      bomCreated += 1
    }

    /* ---------- ② 施工准备任务 + 按系统的点位施工任务 ---------- */
    const existTasks = await db.tasks.where('projectId').equals(projectId).toArray()
    const taskNames = new Set(existTasks.map((t) => t.name))
    const phaseOf = (name: string) => (project.phases ?? []).find((p) => p.name.includes(name))?.id
    const base = new Date(survey.date || project.startDate || now.slice(0, 10)).getTime()
    const newTasks: Task[] = []
    const pushTask = (name: string, days: number, desc: string, startOffset: number, phaseId?: string) => {
      if (taskNames.has(name)) return false
      const s = new Date(base + startOffset * 86400000).toISOString().slice(0, 10)
      const e = new Date(base + (startOffset + days) * 86400000).toISOString().slice(0, 10)
      newTasks.push({
        id: uid('task'),
        projectId,
        name,
        ownerId,
        memberIds: [],
        startDate: s,
        dueDate: e,
        actualEndDate: undefined,
        status: 'todo',
        progress: 0,
        priority: 'medium',
        description: desc,
        order: newTasks.length,
        kind: 'normal',
        phaseId,
        createdAt: now,
        updatedAt: now,
      } as Task)
      return true
    }

    pushTask('施工方案编制与交底', 3, '依据勘察结果编制施工方案，组织设计交底', 0, phaseOf('勘察设计'))
    pushTask('材料采购与进场报验', 7, `按勘察材料预算采购（${bomWrites.length} 项），进场前完成报验`, 3, phaseOf('采购备货'))
    pushTask('施工前现场准备', 2, '脚手架、临时用电、安全交底等进场准备', 10, phaseOf('施工安装'))

    // 点位按系统汇总成施工任务，数量写进描述，施工员一天要干多少一目了然
    const bySystem = new Map<string, { qty: number; count: number }>()
    for (const p of points) {
      const row = bySystem.get(p.system) ?? { qty: 0, count: 0 }
      row.qty += Number(p.quantity) || 0
      row.count += 1
      bySystem.set(p.system, row)
    }
    let offset = 12
    for (const [system, row] of bySystem) {
      const label = POINT_SYSTEM_LABEL[system as ProjectPoint['system']] ?? system
      const days = Math.max(2, Math.min(15, Math.ceil(row.qty / 10)))
      pushTask(`${label}点位施工（${row.qty} 个点位）`, days, `共 ${row.count} 条点位、${row.qty} 个，按点位明细施工`, offset, phaseOf('施工安装'))
      offset += days
    }

    /* ---------- ③ 勘察风险 → 风险台账（勾选才生成） ---------- */
    const newRisks: Risk[] = []
    if (opts.makeRisks && survey.risks?.trim()) {
      const existRisks = await db.risks.where('projectId').equals(projectId).toArray()
      const title = `勘察风险：${survey.risks.trim().slice(0, 30)}`
      if (!existRisks.some((r) => r.title === title)) {
        newRisks.push({
          id: uid('risk'),
          projectId,
          title,
          category: 'quality',
          level: 'medium',
          status: 'open',
          foundAt: survey.date || now.slice(0, 10),
          description: survey.risks,
          createdAt: now,
          updatedAt: now,
        } as Risk)
      }
    }

    const totalQty = points.reduce((a, p) => a + (Number(p.quantity) || 0), 0)
    await db.transaction('rw', db.bomItems, db.tasks, db.risks, db.surveys, async () => {
      if (bomWrites.length) await db.bomItems.bulkPut(bomWrites)
      if (newTasks.length) await db.tasks.bulkPut(newTasks)
      if (newRisks.length) await db.risks.bulkPut(newRisks)
      await repo.update(surveyId, {
        generated: true,
        pointCount: totalQty || survey.pointCount,
        updatedAt: now,
      })
    })
    await dispatch({ type: 'project:recalc', projectId })

    return {
      bom: bomWrites.length,
      tasks: newTasks.length,
      risks: newRisks.length,
      created: { bom: bomCreated, tasks: newTasks.length, risks: newRisks.length },
      skipped: { bom: bomSkipped, tasks: existTasks.length },
      points: totalQty,
    }
  },
}