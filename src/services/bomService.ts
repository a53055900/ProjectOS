import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import { recalcBom, rateOf } from '@/automation/rules'
import type { BomItem, WorkQuantity } from '@/models'
import { cmpText } from '@/utils/sort'

const bomRepo = createRepository<BomItem>(db.bomItems, 'bom')
const qtyRepo = createRepository<WorkQuantity>(db.workQty, 'wq')

/** BOM 计划清单（P0-5）：一切「率」的分母 */
export const bomService = {
  ...bomRepo,

  async byProject(projectId: string, kind?: BomItem['kind']): Promise<BomItem[]> {
    const list = await db.bomItems.where('projectId').equals(projectId).toArray()
    return (kind ? list.filter((b) => b.kind === kind) : list).sort((a, b) => cmpText(a.name, b.name))
  },

  async create(data: Omit<BomItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<BomItem> {
    const rec = await bomRepo.create(data)
    await recalcBom(rec.projectId)
    await dispatch({ type: 'project:recalc', projectId: rec.projectId })
    return rec
  },

  async update(id: string, patch: Partial<BomItem>): Promise<void> {
    await bomRepo.update(id, patch)
    const cur = await bomRepo.get(id)
    if (cur) {
      await recalcBom(cur.projectId)
      await dispatch({ type: 'project:recalc', projectId: cur.projectId })
    }
  },

  async remove(id: string): Promise<void> {
    const cur = await bomRepo.get(id)
    await bomRepo.remove(id)
    if (cur) {
      await recalcBom(cur.projectId)
      await dispatch({ type: 'project:recalc', projectId: cur.projectId })
    }
  },

  /** 四率汇总（驾驶舱 / 报表） */
  async summary(projectId: string) {
    const items = await this.byProject(projectId)
    const rates = items.map(rateOf)
    const total = (k: 'planQty' | 'arrivedQty' | 'installedQty' | 'debuggedQty' | 'acceptedQty') =>
      rates.reduce((a, r) => a + r[k], 0)
    const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0)
    return {
      items: items.map((it) => ({ ...it, ...rateOf(it) })),
      planQty: total('planQty'),
      arrivedQty: total('arrivedQty'),
      installedQty: total('installedQty'),
      debuggedQty: total('debuggedQty'),
      acceptedQty: total('acceptedQty'),
      arrivedRate: pct(total('arrivedQty'), total('planQty')),
      installedRate: pct(total('installedQty'), total('planQty')),
      debuggedRate: pct(total('debuggedQty'), total('planQty')),
      acceptedRate: pct(total('acceptedQty'), total('planQty')),
      planAmount: items.reduce((a, b) => a + b.planQty * b.planPrice, 0),
    }
  },
}

/** 施工量（P0-9）：日报里的「安装摄像机 20 台」 */
export const workQtyService = {
  ...qtyRepo,

  async byProject(projectId: string): Promise<WorkQuantity[]> {
    const list = await db.workQty.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.date, a.date))
  },

  async byReport(reportId: string): Promise<WorkQuantity[]> {
    const all = await db.workQty.toArray()
    return all.filter((w) => w.reportId === reportId)
  },

  async create(data: Omit<WorkQuantity, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<WorkQuantity> {
    const rec = await qtyRepo.create(data)
    await dispatch({ type: 'bom:recalc', projectId: rec.projectId })
    await dispatch({ type: 'project:recalc', projectId: rec.projectId })
    return rec
  },

  async update(id: string, patch: Partial<WorkQuantity>): Promise<void> {
    await qtyRepo.update(id, patch)
    const cur = await qtyRepo.get(id)
    if (cur) {
      await dispatch({ type: 'bom:recalc', projectId: cur.projectId })
      await dispatch({ type: 'project:recalc', projectId: cur.projectId })
    }
  },

  async remove(id: string): Promise<void> {
    const cur = await qtyRepo.get(id)
    await qtyRepo.remove(id)
    if (cur) {
      await dispatch({ type: 'bom:recalc', projectId: cur.projectId })
      await dispatch({ type: 'project:recalc', projectId: cur.projectId })
    }
  },

  /** 按施工对象汇总（报表用） */
  async rollup(projectId: string) {
    const list = await this.byProject(projectId)
    const map = new Map<string, { target: string; unit: string; quantity: number; days: number }>()
    for (const w of list) {
      const cur = map.get(w.target) ?? { target: w.target, unit: w.unit, quantity: 0, days: 0 }
      cur.quantity += w.quantity
      cur.days += 1
      map.set(w.target, cur)
    }
    return [...map.values()].sort((a, b) => b.quantity - a.quantity)
  },
}
