import { db } from '@/database'
import { createRepository } from './base'
import { n2, makeCode } from '@/utils'
import { dispatch } from '@/automation/engine'
import type { Contract, Payment } from '@/models'

const ctRepo = createRepository<Contract>(db.contracts, 'ctr')
const payRepo = createRepository<Payment>(db.payments, 'pay')

export const contractService = {
  ...ctRepo,

  async nextCode(): Promise<string> {
    const all = await ctRepo.list()
    return makeCode('HT', all.length + 1)
  },

  async byProject(projectId: string): Promise<Contract[]> {
    return db.contracts.where('projectId').equals(projectId).toArray()
  },

  async remove(id: string): Promise<void> {
    const pays = await db.payments.where('contractId').equals(id).toArray()
    await payRepo.bulkRemove(pays.map((p) => p.id))
    await ctRepo.remove(id)
  },
}

export const paymentService = {
  ...payRepo,

  async byContract(contractId: string): Promise<Payment[]> {
    const list = await db.payments.where('contractId').equals(contractId).toArray()
    return list.sort((a, b) => a.planDate.localeCompare(b.planDate))
  },

  async byProject(projectId: string): Promise<Payment[]> {
    const list = await db.payments.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => a.planDate.localeCompare(b.planDate))
  },

  /** 一键收款 */
  async receive(id: string, amount: number, date?: string): Promise<void> {
    const cur = await payRepo.get(id)
    if (!cur) return
    await payRepo.update(id, {
      received: n2(cur.received + amount),
      receivedAt: date ?? new Date().toISOString().slice(0, 10),
    })
    if (cur.projectId) await dispatch({ type: 'project:recalc', projectId: cur.projectId })
  },

  async create(p: Omit<Payment, 'id' | 'createdAt' | 'updatedAt'>): Promise<Payment> {
    const rec = await payRepo.create(p)
    if (rec.projectId) await dispatch({ type: 'project:recalc', projectId: rec.projectId })
    return rec
  },

  async remove(id: string): Promise<void> {
    const cur = await payRepo.get(id)
    await payRepo.remove(id)
    if (cur?.projectId) await dispatch({ type: 'project:recalc', projectId: cur.projectId })
  },

  async summary(projectId: string) {
    const list = await this.byProject(projectId)
    const amount = n2(list.reduce((a, p) => a + p.amount, 0))
    const received = n2(list.reduce((a, p) => a + p.received, 0))
    return {
      rows: list,
      amount,
      received,
      outstanding: n2(amount - received),
      rate: amount ? n2((received / amount) * 100) : 0,
      overdue: list.filter((p) => p.received < p.amount && p.planDate < new Date().toISOString().slice(0, 10)).length,
    }
  },
}
