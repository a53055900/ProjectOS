import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import type { ServiceTicket } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<ServiceTicket>(db.tickets, 'tkt')

export const ticketService = {
  ...repo,

  /** 售后工单保存 → 维修成本自动生成（P1-15） */
  async create(data: Omit<ServiceTicket, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<ServiceTicket> {
    const rec = await repo.create(data)
    await dispatch({ type: 'ticket:saved', ticketId: rec.id })
    return rec
  },

  async update(id: string, patch: Partial<ServiceTicket>): Promise<void> {
    await repo.update(id, patch)
    await dispatch({ type: 'ticket:saved', ticketId: id })
  },

  async remove(id: string): Promise<void> {
    await repo.remove(id)
    await dispatch({ type: 'ticket:removed', ticketId: id })
  },

  async byProject(projectId: string): Promise<ServiceTicket[]> {
    const list = await db.tickets.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.reportedAt, a.reportedAt))
  },

  async byStatus(status: ServiceTicket['status']): Promise<ServiceTicket[]> {
    return db.tickets.where('status').equals(status).toArray()
  },

  async stats() {
    const all = await repo.list()
    const byStatus: Record<string, number> = {}
    all.forEach((t) => (byStatus[t.status] = (byStatus[t.status] ?? 0) + 1))
    return { total: all.length, byStatus, cost: all.reduce((a, t) => a + t.cost, 0) }
  },
}
