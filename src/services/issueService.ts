import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import { TODAY } from '@/utils'
import type { Issue, IssueStatus } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<Issue>(db.issues, 'iss')

export const issueService = {
  ...repo,

  async create(data: Omit<Issue, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<Issue> {
    const rec = await repo.create(data)
    await dispatch({ type: 'issue:saved', issueId: rec.id })
    return rec
  },

  async update(id: string, patch: Partial<Issue>): Promise<void> {
    await repo.update(id, patch)
    await dispatch({ type: 'issue:saved', issueId: id })
  },

  async remove(id: string): Promise<void> {
    const old = await repo.get(id)
    await repo.remove(id)
    if (old) await dispatch({ type: 'issue:removed', issueId: id, projectId: old.projectId })
  },

  async byProject(projectId: string): Promise<Issue[]> {
    const list = await db.issues.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.foundAt, a.foundAt))
  },

  async byStatus(status: IssueStatus): Promise<Issue[]> {
    return db.issues.where('status').equals(status).toArray()
  },

  /** 推进问题状态：发现 → 分配 → 处理 → 验证 → 关闭 */
  async advance(id: string): Promise<void> {
    const it = await repo.get(id)
    if (!it) return
    const flow: IssueStatus[] = ['open', 'processing', 'verifying', 'closed']
    const next = flow[Math.min(flow.indexOf(it.status) + 1, flow.length - 1)]
    await repo.update(id, {
      status: next,
      solvedAt: next === 'closed' ? new Date().toISOString().slice(0, 10) : it.solvedAt,
      closedAt: next === 'closed' ? TODAY() : it.closedAt,
    } as Partial<Issue>)
    await dispatch({ type: 'issue:saved', issueId: id })
  },

  async stats() {
    const all = await repo.list()
    const byStatus: Record<string, number> = {}
    all.forEach((i) => (byStatus[i.status] = (byStatus[i.status] ?? 0) + 1))
    const closed = all.filter((i) => i.status === 'closed')
    const avgDays = closed.length
      ? closed.reduce((a, i) => a + (i.solvedAt ? (new Date(i.solvedAt).getTime() - new Date(i.foundAt).getTime()) / 86400000 : 0), 0) / closed.length
      : 0
    return { total: all.length, byStatus, avgDays: Math.round(avgDays * 10) / 10 }
  },
}
