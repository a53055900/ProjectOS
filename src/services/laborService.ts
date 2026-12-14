import { db } from '@/database'
import { createRepository } from './base'
import { upsertAutoCost, removeAutoCost } from '@/automation/engine'
import { n2 } from '@/utils'
import type { LaborAccount, LaborEntry, Subcontractor } from '@/models'
import { cmpText } from '@/utils/sort'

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
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || cmpText(b.createdAt, a.createdAt))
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

/**
 * 付款落成本：分包用工里「付款」= 真金白银出去了，
 * 按『人工成本』科目并进项目成本，毛利才算得准。
 * 幂等由 engine 的确定性 id（cost_laborEntry_<id>）保证，重复调用只更新不叠加；
 * 人工改过的成本（origin='manual'）不会被自动覆盖。
 */
async function syncCostOfEntry(entry: LaborEntry, sub?: Subcontractor): Promise<void> {
  if (entry.type !== '付款' || !entry.projectId) return
  const name = sub?.name ?? (await db.subcontractors.get(entry.subcontractorId))?.name ?? '分包'
  await upsertAutoCost({
    projectId: entry.projectId,
    category: 'labor',
    amount: n2(entry.amount),
    date: entry.date,
    title: `分包用工 · ${name}`,
    remark: [entry.progress, entry.method, entry.voucher ? `凭证 ${entry.voucher}` : ''].filter(Boolean).join(' · '),
    sourceId: entry.id,
    sourceType: 'laborEntry',
    relatedId: entry.subcontractorId,
  })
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
    const sub = await db.subcontractors.get(data.subcontractorId)
    const entry = await entryRepo.create(data)
    await syncCostOfEntry(entry, sub)
    return entry
  },

  /** 删除流水：付款要把对应的成本一起冲销，否则毛利会虚低 */
  async removeEntry(id: string) {
    await removeAutoCost('laborEntry', id)
    await entryRepo.remove(id)
  },

  /** 删除分包商时连同流水一起删，避免留下孤立账目 */
  async removeSub(id: string) {
    const entries = await entryRepo.list()
    for (const e of entries.filter((x) => x.subcontractorId === id)) {
      await removeAutoCost('laborEntry', e.id)
      await entryRepo.remove(e.id)
    }
    await subRepo.remove(id)
  },

  /**
   * 把已有的付款流水补记成成本（幂等，可重复跑）。
   * 用于本次升级前录的付款记录：不补的话老数据不进毛利。
   */
  async backfillCosts(): Promise<{ synced: number }> {
    const [entries, subs] = await Promise.all([entryRepo.list(), subRepo.list()])
    const byId = new Map(subs.map((s) => [s.id, s]))
    let synced = 0
    for (const e of entries) {
      if (e.type !== '付款' || !e.projectId) continue
      await syncCostOfEntry(e, byId.get(e.subcontractorId))
      synced += 1
    }
    return { synced }
  },
}

export type { LaborAccount }