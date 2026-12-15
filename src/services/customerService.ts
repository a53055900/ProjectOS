import { db } from '@/database'
import { createRepository } from './base'
import type { Customer } from '@/models'

const repo = createRepository<Customer>(db.customers, 'cus')

export const customerService = {
  ...repo,

  /** 按名称查找，不存在则自动创建（用于项目表单直接输入甲方名称时沉淀为客户档案） */
  async ensureByName(name: string, extra: Partial<Customer> = {}): Promise<Customer> {
    const found = await db.customers.where('name').equals(name).first()
    if (found) return found
    return repo.create({ name, contactIds: [], ...extra } as Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>)
  },

  async listSimple(): Promise<{ value: string; label: string }[]> {
    const all = await db.customers.orderBy('name').toArray()
    return all.map((c) => ({ value: c.id, label: c.name }))
  },

  /** 客户维度统计：项目数 / 合同总额 / 状态 */
  async stats(): Promise<(Customer & { count: number; amount: number; doing: number; done: number })[]> {
    const [customers, projects] = await Promise.all([db.customers.toArray(), db.projects.toArray()])
    const map = new Map<string, { count: number; amount: number; doing: number; done: number }>()
    for (const p of projects) {
      const key = p.customerId ?? `__name:${p.customer}`
      const cur = map.get(key) ?? { count: 0, amount: 0, doing: 0, done: 0 }
      cur.count += 1
      cur.amount += p.contractAmount || 0
      if (p.status === 'completed') cur.done += 1
      else if (p.status !== 'archived') cur.doing += 1
      map.set(key, cur)
    }
    return customers.map((c) => ({ ...c, ...(map.get(c.id) ?? { count: 0, amount: 0, doing: 0, done: 0 }) }))
  },

  /** 把历史项目里的客户文本收敛为实体，避免"同一客户打错字变两家"（P1-13） */
  async syncFromProjects(): Promise<number> {
    const [projects, exists] = await Promise.all([db.projects.toArray(), repo.list()])
    const known = new Set(exists.map((c) => c.name))
    const todo = projects.map((p) => p.customer).filter((n): n is string => !!n && !known.has(n))
    const uniq = [...new Set(todo)]
    if (!uniq.length) return 0
    for (const name of uniq) {
      const rec = await repo.create({ name, contactIds: [] } as Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>)
      known.add(name)
      const related = projects.filter((p) => p.customer === name)
      for (const p of related) {
        await db.projects.put({ ...p, customerId: rec.id, updatedAt: new Date().toISOString() })
      }
    }
    return uniq.length
  },
}
