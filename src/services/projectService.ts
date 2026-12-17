import { db } from '@/database'
import { projectWarehouse } from '@/models'
import { routeOf } from './inventoryService'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import { recalcProjectProgress, setManualProgress, clearManualProgress, computeAutoProgress } from '@/automation/rules'
import { daysLeft, isOverdue, clamp, makeCode } from '@/utils'
import type { Project, ProjectStatus } from '@/models'
import { apiPost } from '@/data/remote'

const repo = createRepository<Project>(db.projects, 'prj')

/** 是否已归档（软删除） */
export function isArchivedProject(p: Project): boolean {
  return !!p.deletedAt
}

/** 新项目默认阶段（弱电项目标准生命周期） */
export function defaultPhases(startDate: string, endDate: string) {
  const names: { name: string; weight: number }[] = [
    { name: '勘察设计', weight: 10 },
    { name: '采购备货', weight: 15 },
    { name: '施工安装', weight: 35 },
    { name: '调试验收', weight: 30 },
    { name: '竣工交付', weight: 10 },
  ]
  const total = Math.max(1, new Date(endDate).getTime() - new Date(startDate).getTime())
  const uid = () => `ph_${Math.random().toString(36).slice(2, 9)}`
  return names.map((n, i) => {
    const s = new Date(new Date(startDate).getTime() + (total * i) / names.length).toISOString().slice(0, 10)
    const e = new Date(new Date(startDate).getTime() + (total * (i + 1)) / names.length).toISOString().slice(0, 10)
    return { id: uid(), name: n.name, start: s, end: e, progress: 0, status: 'todo' as const, weight: n.weight }
  })
}

export interface ProjectStat {
  total: number
  building: number
  accepting: number
  delayed: number
  planning: number
  completed: number
  totalAmount: number
}

export const projectService = {
  ...repo,

    /** 活动项目列表（排除已归档 / 软删除） */
  async list(): Promise<Project[]> {
    const all = await repo.list()
    return all.filter((p) => !p.deletedAt)
  },

  /** 已归档项目（软删除，数据保留可查） */
  async listArchived(): Promise<Project[]> {
    const out: Project[] = []
    let cursor: string | undefined
    for (let i = 0; i < 20; i++) {
      const res = await repo.source.list({ limit: 500, cursor, includeDeleted: true })
      out.push(...(res.items as Project[]))
      if (!res.nextCursor) break
      cursor = res.nextCursor
    }
    return out.filter((p) => p.deletedAt).sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''))
  },

  /**
   * 归档（不是删除）：status 置 archived，数据全部在册、可查、可取消归档，
   * 只是不再计入活动项目与经营统计。前置硬校验：项目仓余料必须为 0。
   */
  async archiveProject(id: string): Promise<void> {
    await this.assertWarehouseSettled(id)
    await repo.update(id, { status: 'archived' } as Partial<Project>)
  },

  /** 取消归档：回到「在建」，状态可再手动调整 */
  async unarchiveProject(id: string): Promise<void> {
    await repo.update(id, { status: 'building' } as Partial<Project>)
  },

  /**
   * 删除到回收站：保留全部子表数据，仅标记 deletedAt，可在回收站恢复。
   * 同样要求项目仓余料为 0。
   */
  async removeProject(id: string): Promise<void> {
    await this.assertWarehouseSettled(id)
    await repo.update(id, { deletedAt: new Date().toISOString() } as Partial<Project>)
  },

  /** 项目仓（虚拟仓）余额必须为 0，否则账永远平不了，直接拦并说明去哪清 */
  async assertWarehouseSettled(id: string): Promise<void> {
    const wh = projectWarehouse(id)
    const txs = await db.stockTx.where('projectId').equals(id).toArray()
    const left = new Map<string, number>()
    for (const t of txs) {
      const r = routeOf(t)
      if (!r) continue
      if (r.to === wh) left.set(t.materialId, (left.get(t.materialId) ?? 0) + t.quantity)
      if (r.from === wh) left.set(t.materialId, (left.get(t.materialId) ?? 0) - t.quantity)
    }
    const pending = [...left.entries()].filter(([, q]) => q > 0.0001)
    if (pending.length) {
      const mats = await db.materials.toArray()
      const nameOf = (mid: string) => mats.find((m) => m.id === mid)?.name ?? mid
      const amount = pending.reduce((a, [mid, q]) => a + q * (mats.find((m) => m.id === mid)?.unitPrice ?? 0), 0)
      const list = pending.slice(0, 3).map(([mid, q]) => `${nameOf(mid)} ${q}`).join('、')
      throw new Error(
        `项目仓还有 ${pending.length} 种余料（约 ¥${amount.toFixed(2)}）：${list}${pending.length > 3 ? ' 等' : ''}。请先在「项目仓」页签里清算（退库或报损）再归档。`,
      )
    }
  },

  /**
   * 从回收站恢复。
   * 服务端模式下必须走显式 restore 接口：PATCH 里 deletedAt: undefined 会被 JSON.stringify 丢掉，
   * 结果是「提示恢复成功、列表里还是没有」。本地模式（纯 IndexedDB）直接清字段。
   */
  async restoreProject(id: string): Promise<void> {
    if (repo.source.mode === 'local') {
      await db.projects.update(id, { deletedAt: undefined })
      return
    }
    await apiPost(`/projects/${id}/restore`)
  },

  /** 下一个项目编号 PRJ-2026-00N */
  async nextCode(): Promise<string> {
    const all = await db.projects.toArray()
    return makeCode('PRJ', all.length + 1)
  },

  /** 新建项目：自动生成编号与默认阶段（P0-1） */
  async create(
    data: Omit<Project, 'id' | 'createdAt' | 'updatedAt' | 'phases'> & {
      id?: string
      phases?: Project['phases']
      withDefaultPhases?: boolean
    },
  ): Promise<Project> {
    const { withDefaultPhases = true, ...rest } = data
    const phases = rest.phases?.length ? rest.phases : withDefaultPhases ? defaultPhases(rest.startDate, rest.endDate) : []
    const rec = await repo.create({ ...rest, phases, code: rest.code || (await this.nextCode()) } as Parameters<typeof repo.create>[0])
    await dispatch({ type: 'project:recalc', projectId: rec.id })
    return rec
  },

  async update(id: string, patch: Partial<Project>): Promise<void> {
    await repo.update(id, patch)
    await dispatch({ type: 'project:recalc', projectId: id })
  },

  /** 人工锁定进度（留痕） */
  setManualProgress,
  /** 恢复自动进度 */
  clearManualProgress,
  /** 立即重算 */
  recalc: (projectId: string) => recalcProjectProgress(projectId),
  autoProgress: computeAutoProgress,

  /** 项目是否延期（计划结束已过且未完成） */
  isDelayed(p: Project): boolean {
    if (p.status === 'completed' || p.status === 'archived') return false
    const left = daysLeft(p.endDate)
    return left !== null && left < 0
  },

  /** 剩余天数（负数代表已超期） */
  remainDays(p: Project): number | null {
    return daysLeft(p.endDate)
  },

  async stats(): Promise<ProjectStat> {
    const all = await this.list()
    return {
      total: all.length,
      building: all.filter((p) => p.status === 'building').length,
      accepting: all.filter((p) => p.status === 'accepting').length,
      delayed: all.filter((p) => this.isDelayed(p)).length,
      planning: all.filter((p) => p.status === 'planning').length,
      completed: all.filter((p) => p.status === 'completed').length,
      totalAmount: all.reduce((a, b) => a + b.contractAmount, 0),
    }
  },

  async byStatus(status: ProjectStatus): Promise<Project[]> {
    const list = await db.projects.where('status').equals(status).toArray()
    return list.filter((p) => !p.deletedAt)
  },

  /** 项目卡片聚合数据 */
  async summarize(projectId: string) {
    const [tasks, reports, devices, materials, issues, costs, photos, docs, changes, tickets] = await Promise.all([
      db.tasks.where('projectId').equals(projectId).toArray(),
      db.reports.where('projectId').equals(projectId).toArray(),
      db.devices.where('projectId').equals(projectId).toArray(),
      db.materials.filter((m) => m.projectId === projectId).toArray(),
      db.issues.where('projectId').equals(projectId).toArray(),
      db.costs.where('projectId').equals(projectId).toArray(),
      db.photos.where('projectId').equals(projectId).toArray(),
      db.docs.where('projectId').equals(projectId).toArray(),
      db.changes.where('projectId').equals(projectId).toArray(),
      db.tickets.where('projectId').equals(projectId).toArray(),
    ])

    const hours = reports.reduce((a, r) => a + (r.hours || 0), 0)
    const laborCost = await laborCostOf(reports)
    const totalCost = costs.reduce((a, c) => a + c.amount, 0)

    return {
      taskCount: tasks.length,
      taskDone: tasks.filter((t) => t.status === 'done').length,
      taskOverdue: tasks.filter((t) => t.status !== 'done' && isOverdue(t.dueDate)).length,
      memberCount: new Set([...tasks.map((t) => t.ownerId), ...tasks.flatMap((t) => t.memberIds)]).size,
      deviceCount: devices.length,
      materialCount: materials.length,
      issueCount: issues.length,
      issueOpen: issues.filter((i) => i.status !== 'closed').length,
      reportCount: reports.length,
      hours,
      laborCost,
      totalCost,
      photoCount: photos.length,
      docCount: docs.length,
      changeCount: changes.length,
      ticketCount: tickets.length,
    }
  },

  /** 依据阶段进度重算项目总体进度 */
  async recalcProgress(projectId: string): Promise<number> {
    const p = await repo.get(projectId)
    if (!p || !p.phases.length) return p?.progress ?? 0
    const avg = p.phases.reduce((a, ph) => a + ph.progress, 0) / p.phases.length
    return Math.round(clamp(avg))
  },
}

/** 依据日报工时 × 员工小时工资 计算人工成本 */
export async function laborCostOf(reports: { employeeId: string; hours: number }[]): Promise<number> {
  const emps = await db.employees.toArray()
  const map = new Map(emps.map((e) => [e.id, e.hourRate]))
  return reports.reduce((a, r) => a + r.hours * (map.get(r.employeeId) ?? 0), 0)
}
