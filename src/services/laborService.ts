import { db } from '@/database'
import { createRepository } from './base'
import { upsertAutoCost, removeAutoCost } from '@/automation/engine'
import { n2 } from '@/utils'
import type { LaborAccount, LaborEntry, LaborProjectDetail, Subcontractor } from '@/models'
import { cmpText } from '@/utils/sort'

const subRepo = createRepository<Subcontractor>(db.subcontractors, 'sc')
const entryRepo = createRepository<LaborEntry>(db.laborEntries, 'lb')

const PROGRESS: LaborEntry['type'][] = ['进度确认']
const SETTLE: LaborEntry['type'][] = ['结算确认']

/** 流水按账务顺序排：日期优先，同日按创建时间 */
function chrono(a: LaborEntry, b: LaborEntry): number {
  return (a.date || '').localeCompare(b.date || '') || cmpText(a.createdAt, b.createdAt)
}

/**
 * 一个项目上的确认额。
 *
 * 规则（对应 95+ 方案 C1）：
 * - 没有「结算确认」：确认额 = 进度确认合计；
 * - 有「结算确认」：以**最后一条**为准，它是这个项目的累计终价，覆盖之前的进度；
 * - 终价之后又报了进度：说明有增补工程，增补额再加进去；
 * - 终价低于此前进度：允许（调减/让价），差额自然体现为负向调整，不吞掉；
 * - 扣款始终单独减。
 */
export function computeProjectDetail(projectId: string, list: LaborEntry[]): LaborProjectDetail {
  const sorted = [...list].sort(chrono)
  let settleIdx = -1
  sorted.forEach((e, i) => {
    if (SETTLE.includes(e.type)) settleIdx = i
  })
  const deduct = n2(sorted.filter((e) => e.type === '扣款').reduce((a, e) => a + n2(e.amount), 0))
  /**
   * 出勤工日只认「进度确认」上的 days，且**不跟着结算走**：
   * 结算确认是金额覆盖（终价盖掉此前报的进度），但人实实在在出勤了那么多天，
   * 天数是事实记录，不该被终价抹掉。所以这里全量累加，不看位置。
   */
  const days = n2(sorted.filter((e) => PROGRESS.includes(e.type)).reduce((a, e) => a + n2(e.days ?? 0), 0))

  if (settleIdx < 0) {
    const progress = n2(sorted.filter((e) => PROGRESS.includes(e.type)).reduce((a, e) => a + n2(e.amount), 0))
    return { projectId, progress, settledTotal: null, afterSettle: 0, confirmed: progress, deduct, payable: n2(progress - deduct), days }
  }

  const before = sorted.slice(0, settleIdx)
  const after = sorted.slice(settleIdx + 1)
  const progress = n2(before.filter((e) => PROGRESS.includes(e.type)).reduce((a, e) => a + n2(e.amount), 0))
  const settledTotal = n2(sorted[settleIdx]!.amount)
  const afterSettle = n2(after.filter((e) => PROGRESS.includes(e.type)).reduce((a, e) => a + n2(e.amount), 0))
  const confirmed = n2(settledTotal + afterSettle)
  return { projectId, progress, settledTotal, afterSettle, confirmed, deduct, payable: n2(confirmed - deduct), days }
}

export function computeAccount(sub: Subcontractor, entries: LaborEntry[]): LaborAccount {
  const mine = entries
    .filter((e) => e.subcontractorId === sub.id)
    // 已作废的流水只在明细里显示为「已作废」，不再进任何金额口径
    .filter((e) => !e.voidedAt)
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || cmpText(b.createdAt, a.createdAt))
  const paid = n2(mine.filter((e) => e.type === '付款').reduce((a, e) => a + n2(e.amount), 0))

  /* 按项目分组算确认额：同一个分包商跨两个项目时，各自的终价互不覆盖 */
  const byProject = new Map<string, LaborEntry[]>()
  for (const e of mine) {
    const key = e.projectId || ''
    const list = byProject.get(key)
    if (list) list.push(e)
    else byProject.set(key, [e])
  }
  const projects: LaborProjectDetail[] = []
  for (const [projectId, list] of byProject) projects.push(computeProjectDetail(projectId, list))

  const payable = n2(projects.reduce((a, p) => a + p.payable, 0))
  const confirmed = n2(projects.reduce((a, p) => a + p.confirmed, 0))
  const days = n2(projects.reduce((a, p) => a + p.days, 0))
  const due = n2(payable - paid)
  return {
    sub,
    payable,
    paid,
    due,
    ratio: payable > 0 ? Math.min(1, Math.max(0, paid / payable)) : 0,
    lastDate: mine[0]?.date ?? '',
    entries: mine,
    projects,
    confirmed,
    days,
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

  /**
   * 作废流水（95+ 方案 08 / C3）：
   * 已记账的流水不删除，只标作废并写原因；付款同时冲销对应人工成本。
   * 服务端会在同一事务里复核余额、冲销成本、写审计；本地模式在这里做等价处理。
   */
  async voidEntry(id: string, reason: string, by = '管理员') {
    const clean = String(reason || '').trim()
    if (!clean) throw new Error('作废必须填写原因')
    const entry = await entryRepo.get(id)
    if (!entry) throw new Error('这笔流水不存在')
    if (entry.voidedAt) return entry
    if (entryRepo.source.mode !== 'local') {
      const { apiPost } = await import('@/data/remote')
      const res = await apiPost<{ id: string; voidedAt: string }>(`/labor-entries/${id}/void`, { reason: clean, operator: by })
      return { ...entry, voidedAt: res.voidedAt, voidedBy: by, voidReason: clean }
    }
    await db.transaction('rw', db.laborEntries, db.costs, async () => {
      await entryRepo.update(id, {
        voidedAt: new Date().toISOString(),
        voidedBy: by,
        voidReason: clean,
      } as Partial<LaborEntry>)
      if (entry.type === '付款') await removeAutoCost('laborEntry', id)
    })
    return (await entryRepo.get(id)) ?? entry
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