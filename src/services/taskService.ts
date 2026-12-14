import dayjs from 'dayjs'
import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import { isOverdue } from '@/utils'
import type { Task, TaskDependency, TaskStatus } from '@/models'
import { isServerWorker } from '@/data/serverSession'
import { cmpText } from '@/utils/sort'

const repo = createRepository<Task>(db.tasks, 'tsk')

/** 把 ownerId + memberIds 并入项目成员清单，同时触发进度重算（覆盖仓储默认方法，保证事件被发出） */
async function notifyMembers(task: Task): Promise<void> {
  const project = await db.projects.get(task.projectId)
  if (project) {
    const merged = new Set([project.ownerId, ...(project.memberIds ?? []), task.ownerId, ...(task.memberIds ?? [])])
    if (!merged.size) return
    await db.projects.put({ ...project, memberIds: [...merged], updatedAt: new Date().toISOString() })
  }
  await dispatch({ type: 'project:recalc', projectId: task.projectId })
}

export const taskService = {
  ...repo,

  async create(data: Omit<Task, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<Task> {
    const rec = await repo.create(data)
    await notifyMembers(rec)
    return rec
  },

  async update(id: string, patch: Partial<Task>): Promise<void> {
    await repo.update(id, patch)
    const cur = await repo.get(id)
    if (cur) await notifyMembers(cur)
  },

  async remove(id: string): Promise<void> {
    const cur = await repo.get(id)
    await repo.remove(id)
    if (cur) await dispatch({ type: 'project:recalc', projectId: cur.projectId })
  },

  async byProject(projectId: string): Promise<Task[]> {
    const list = await db.tasks.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => a.order - b.order || cmpText(a.startDate, b.startDate))
  },

  async byStatus(status: TaskStatus): Promise<Task[]> {
    return db.tasks.where('status').equals(status).toArray()
  },

  /** 今日到期 / 进行中的任务 */
  async todayTasks() {
    const all = await db.tasks.toArray()
    const today = new Date().toISOString().slice(0, 10)
    return {
      due: all.filter((t) => t.dueDate === today && t.status !== 'done'),
      doing: all.filter((t) => t.status === 'doing'),
      overdue: all.filter((t) => t.status !== 'done' && isOverdue(t.dueDate)),
    }
  },

  /** 拖动排序后批量写回 */
  async reorder(ids: string[]): Promise<void> {
    await db.transaction('rw', db.tasks, async () => {
      for (let i = 0; i < ids.length; i++) {
        const t = await db.tasks.get(ids[i]!)
        if (t) await db.tasks.put({ ...t, order: i })
      }
    })
  },

  /** 修改进度：100 自动完成 */
  async setProgress(id: string, progress: number): Promise<void> {
    if (!Number.isFinite(progress) || progress < 0 || progress > 100) throw new Error('任务进度必须在 0 到 100 之间')
    const t = await repo.get(id)
    if (!t) return
    if (isServerWorker()) {
      await repo.update(id, { progress: Math.round(progress) })
      return
    }
    const status: TaskStatus = progress >= 100 ? 'done' : t.status === 'done' ? 'doing' : t.status
    await repo.update(id, {
      progress,
      status,
      actualEndDate: progress >= 100 ? (t.actualEndDate ?? new Date().toISOString().slice(0, 10)) : undefined,
    } as Partial<Task>)
  },
}

/* ============================================================
   关键路径（CPM）计算
   基于任务依赖关系（TaskDependency）与工期，做正推/逆推，
   得出每个任务的最早/最晚开始结束、总浮动时差，并判定关键任务。
   仅支持同项目内的依赖（跨项目依赖自动忽略）。
   ============================================================ */

export interface CpmNode {
  id: string
  duration: number
  es: number
  ef: number
  ls: number
  lf: number
  slack: number
  critical: boolean
}

export interface CpmResult {
  /** 任务 id → CPM 节点（天数，以项目开始为 0） */
  nodes: Record<string, CpmNode>
  /** 拓扑序（用于关键路径串联展示） */
  order: string[]
  /** 项目总工期（天） */
  projectFinish: number
  /** 关键任务 id（浮动时差为 0） */
  criticalIds: string[]
}

export function computeCriticalPath(tasks: Task[]): CpmResult {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const durationOf = (t: Task) => Math.max(1, dayjs(t.dueDate).diff(dayjs(t.startDate), 'day'))

  // 前驱 / 后继表（仅保留同项目存在的依赖）
  const preds = new Map<string, TaskDependency[]>()
  const succs = new Map<string, string[]>()
  for (const t of tasks) {
    preds.set(t.id, [])
    succs.set(t.id, [])
  }
  for (const t of tasks) {
    for (const dep of t.dependencies ?? []) {
      if (!byId.has(dep.taskId) || dep.taskId === t.id) continue
      preds.get(t.id)!.push(dep)
      succs.get(dep.taskId)!.push(t.id)
    }
  }

  // Kahn 拓扑排序（按入度 = 前驱数量）
  const indeg = new Map<string, number>()
  for (const t of tasks) indeg.set(t.id, preds.get(t.id)!.length)
  const queue = tasks.filter((t) => indeg.get(t.id) === 0).map((t) => t.id)
  const order: string[] = []
  const adj = new Map<string, string[]>()
  for (const t of tasks) adj.set(t.id, succs.get(t.id)!)
  while (queue.length) {
    const id = queue.shift()!
    order.push(id)
    for (const nxt of adj.get(id)!) {
      indeg.set(nxt, indeg.get(nxt)! - 1)
      if (indeg.get(nxt) === 0) queue.push(nxt)
    }
  }
  // 兜底：若存在环（理论上不应发生），补齐剩余节点
  if (order.length < tasks.length) {
    for (const t of tasks) if (!order.includes(t.id)) order.push(t.id)
  }

  const node: Record<string, CpmNode> = {}
  for (const t of tasks) {
    node[t.id] = { id: t.id, duration: durationOf(t), es: 0, ef: 0, ls: 0, lf: 0, slack: 0, critical: false }
  }

  // 正推
  for (const id of order) {
    const n = node[id]!
    let es = 0
    for (const dep of preds.get(id)!) {
      const p = node[dep.taskId]!
      const lag = dep.lag ?? 0
      if (dep.type === 'FS') es = Math.max(es, p.ef + lag)
      else if (dep.type === 'SS') es = Math.max(es, p.es + lag)
    }
    n.es = es
    n.ef = es + n.duration
    for (const dep of preds.get(id)!) {
      const p = node[dep.taskId]!
      const lag = dep.lag ?? 0
      if (dep.type === 'FF') n.ef = Math.max(n.ef, p.ef + lag)
      else if (dep.type === 'SF') n.ef = Math.max(n.ef, p.es + lag)
    }
  }

  const projectFinish = tasks.reduce((m, t) => Math.max(m, node[t.id]!.ef), 0)

  // 逆推
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]!
    const n = node[id]!
    let lsBound = Infinity
    const outs = succs.get(id)!
    for (const sid of outs) {
      const s = node[sid]!
      const dep = (tasks.find((x) => x.id === sid)?.dependencies ?? []).find((d) => d.taskId === id)
      if (!dep) continue
      const lag = dep.lag ?? 0
      if (dep.type === 'FS') lsBound = Math.min(lsBound, s.ls - lag - n.duration)
      else if (dep.type === 'SS') lsBound = Math.min(lsBound, s.ls - lag)
      else if (dep.type === 'FF') lsBound = Math.min(lsBound, s.lf - lag - n.duration)
      else if (dep.type === 'SF') lsBound = Math.min(lsBound, s.lf - lag - n.duration)
    }
    if (!isFinite(lsBound)) lsBound = projectFinish - n.duration
    n.ls = lsBound
    n.lf = n.ls + n.duration
    n.slack = n.ls - n.es
    n.critical = n.slack <= 0.001
  }

  const criticalIds = order.filter((id) => node[id]!.critical)
  return { nodes: node, order, projectFinish, criticalIds }
}
