import { db } from '@/database'
import { createRepository } from './base'
import { n2, makeCode, uid } from '@/utils'
import { dispatch } from '@/automation/engine'
import { dataMode } from '@/data/mode'
import { apiPost } from '@/data/remote'
import type { Contract, Payment, PaymentMethod } from '@/models'
import { cmpText } from '@/utils/sort'

const ctRepo = createRepository<Contract>(db.contracts, 'ctr')
const payRepo = createRepository<Payment>(db.payments, 'pay')

export interface ReceiveResult {
  payment: Payment
  projectId: string
  project: { id: string; paidAmount: number } | null
  applied: number
  remaining: number
  settled: boolean
}

export const contractService = {
  ...ctRepo,

  async nextCode(): Promise<string> {
    const all = await ctRepo.list()
    return makeCode('HT', all.length + 1)
  },

  async byProject(projectId: string): Promise<Contract[]> {
    return db.contracts.where('projectId').equals(projectId).toArray()
  },

  /**
   * 删除合同。
   *
   * 远端：只发一次 DELETE，由服务端在同一个事务里软删合同并级联软删回款计划。
   * 以前前端先删计划再删合同，两步之间断了就会留下「合同还在、计划没了」的半截数据，
   * 而且回收站恢复时只能恢复合同本身，计划回不来。
   * 本地（IndexedDB）没有事务，仍按先计划后合同的顺序删，避免统计出现孤儿计划。
   */
  async remove(id: string): Promise<void> {
    if (dataMode.value !== 'local') {
      await ctRepo.remove(id)
      return
    }
    const pays = await db.payments.where('contractId').equals(id).toArray()
    await payRepo.bulkRemove(pays.map((p) => p.id))
    await ctRepo.remove(id)
  },
}

export const paymentService = {
  ...payRepo,

  async byContract(contractId: string): Promise<Payment[]> {
    const list = await db.payments.where('contractId').equals(contractId).toArray()
    return list.sort((a, b) => cmpText(a.planDate, b.planDate))
  },

  async byProject(projectId: string): Promise<Payment[]> {
    const list = await db.payments.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(a.planDate, b.planDate))
  },

  /**
   * 一键收款。
   *
   * 关键改动（P0）：不再「读出已收 → 相加 → 整条写回」。
   * 那样两个人同时收款、或手抖点两下，都会在两次读之间丢掉一笔。
   * 现在由服务端在一条事务里做条件累加（received + ? <= amount），
   * 超额直接拒绝，重复提交由幂等键拦掉，项目已付金额同事务回写。
   */
  async receive(
    id: string,
    amount: number,
    date?: string,
    extra?: { method?: PaymentMethod; fileIds?: string[]; remark?: string },
  ): Promise<ReceiveResult> {
    if (!Number.isFinite(amount) || n2(amount) <= 0) throw new Error('请填写正确的实收金额')
    if (dataMode.value !== 'local') {
      return apiPost<ReceiveResult>(`/payments/${encodeURIComponent(id)}/receive`, {
        amount: n2(amount),
        date: date ?? new Date().toISOString().slice(0, 10),
        ...(extra?.method ? { method: extra.method } : {}),
        ...(extra?.fileIds?.length ? { fileIds: extra.fileIds } : {}),
        ...(extra?.remark ? { remark: extra.remark } : {}),
      })
    }
    // 本地模式（仅测试环境）：保持原语义，供离线单测使用
    const cur = await payRepo.get(id)
    if (!cur) throw new Error('回款计划不存在')
    const rest = n2(cur.amount - cur.received)
    if (amount > rest + 0.004) throw new Error(`本次最多可收 ${rest.toFixed(2)}`)
    const next = n2(cur.received + amount)
    const receivedAt = date ?? new Date().toISOString().slice(0, 10)
    const receipts = [...(cur.receipts ?? [])]
    const legacy = n2(cur.received - receipts.reduce((s, r) => s + r.amount, 0))
    if (legacy > 0) receipts.push({ id: uid('opening'), amount: legacy, date: cur.receivedAt ?? '', legacy: true })
    receipts.push({
      id: uid('receipt'), date: receivedAt, amount: n2(amount),
      ...(extra?.method ? { method: extra.method } : {}),
      ...(extra?.fileIds?.length ? { fileIds: extra.fileIds } : {}),
      ...(extra?.remark ? { remark: extra.remark } : {}),
    })
    await payRepo.update(id, {
      receipts,
      received: next,
      receivedAt: date ?? new Date().toISOString().slice(0, 10),
    })
    if (cur.projectId) await dispatch({ type: 'project:recalc', projectId: cur.projectId })
    return {
      payment: { ...cur, received: next, receivedAt, receipts },
      projectId: cur.projectId,
      project: null,
      applied: n2(amount),
      remaining: n2(cur.amount - next),
      settled: n2(cur.amount - next) <= 0.004,
    }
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
