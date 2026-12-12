import { db } from '@/database'
import { createRepository } from './base'
import { n2 } from '@/utils'
import type { LaborAccount, LaborEntry, Subcontractor } from '@/models'

const subRepo = createRepository<Subcontractor>(db.subcontractors, 'sc')
const entryRepo = createRepository<LaborEntry>(db.laborEntries, 'lb')

const PAYABLE: LaborEntry['type'][] = ['进度确认', '结算确认']

/** 单条流水对「应付」的增量：进度/结算确认加、扣款减、付款不计 */
function payableDelta(e: LaborEntry): number {
  if (PAYABLE.includes(e.type)) return n2(e.amount)
  if (e.type === '扣款') return -n2(e.amount)
  return 0
}

export function computeAccount(sub: Subcontractor, entries: LaborEntry[]): LaborAccount {
  const mine = entries
    .filter((e) => e.subcontractorId === sub.id)
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt.localeCompare(a.createdAt))
  const payable = n2(mine.reduce((a, e) => a + payableDelta(e), 0))
  const paid = n2(mine.filter((e) => e.type === '付款').reduce((a, e) => a + n2(e.amount), 0))
  const due = n2(payable - paid)
  return {
    sub,
    payable,
    paid,
    due,
    ratio: payable > 0 ? Math.min(1, Math.max(0, paid / payable)) : 0,
    lastDate: mine[0]?.date ?? '',
    entries: mine,
  }
}

export function computeAccounts(subs: Subcontractor[], entries: LaborEntry[]): LaborAccount[] {
  const bySub = new Map<string, LaborEntry[]>()
  for (const e of entries) {
    const list = bySub.get(e.subcontractorId)
    if (list) list.push(e)
    else bySub.set(e.subcontractorId, [e])
  }
  return subs.map((s) => computeAccount(s, bySub.get(s.id) ?? []))
}

export const laborService = {
  subs: subRepo,
  entries: entryRepo,

  async loadAll(): Promise<{ subs: Subcontractor[]; entries: LaborEntry[]; accounts: LaborAccount[] }> {
    const [subs, entries] = await Promise.all([subRepo.list(), entryRepo.list()])
    return { subs, entries, accounts: computeAccounts(subs, entries) }
  },

  async createSub(data: Omit<Subcontractor, 'id' | 'createdAt' | 'updatedAt'>) {
    return subRepo.create(data)
  },

  async record(data: Omit<LaborEntry, 'id' | 'createdAt' | 'updatedAt'>) {
    return entryRepo.create(data)
  },

  /** 删除分包商时连同流水一起删，避免留下孤立账目 */
  async removeSub(id: string) {
    const entries = await entryRepo.list()
    for (const e of entries.filter((x) => x.subcontractorId === id)) await entryRepo.remove(e.id)
    await subRepo.remove(id)
  },
}

export type { LaborAccount }