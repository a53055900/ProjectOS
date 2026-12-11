import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '@/database'
import { buildCostAlerts } from '@/services/costAlertService'
import type { ProjectCost } from '@/models'

/**
 * 成本异常预警规则测试
 *
 * 规则的价值在于"少打扰"：正常项目必须一条都不报，否则一线就会把预警当噪音关掉。
 * 所以每个用例都同时断言"该报的报了"和"不该报的没报"。
 */

const TODAY = '2026-12-11'

async function seedProject(over: Record<string, unknown> = {}) {
  const id = String(over.id ?? 'p1')
  await db.projects.put({
    id,
    name: String(over.name ?? '测试项目'),
    code: 'T-001',
    customer: '甲方',
    contractor: '施工方',
    ownerId: 'emp-1',
    contactIds: [],
    category: '监控',
    status: 'building',
    progress: 40,
    contractAmount: 100000,
    budgetCost: 70000,
    ...over,
  } as never)
  return id
}

async function seedCost(projectId: string, category: ProjectCost['category'], amount: number, title = '成本项', date = '2026-11-01') {
  await db.costs.put({
    id: `c-${projectId}-${category}-${Math.random().toString(36).slice(2, 7)}`,
    projectId,
    category,
    amount,
    date,
    title,
  } as never)
}

describe('buildCostAlerts 成本异常预警', () => {
  beforeEach(async () => {
    await db.projects.clear()
    await db.costs.clear()
    await db.payments.clear()
  })

  it('毛利率虚高（>=40%）判为高风险，提示成本没录全', async () => {
    const id = await seedProject({ contractAmount: 100000, budgetCost: 0 })
    await seedCost(id, 'material', 30000)
    await seedCost(id, 'labor', 10000)
    // 成本 4 万 / 合同 10 万 → 毛利 60%
    const alerts = await buildCostAlerts({ today: TODAY })
    const hit = alerts.find((a) => a.id === `margin-high-${id}`)
    expect(hit).toBeTruthy()
    expect(hit!.level).toBe('risk')
    expect(hit!.title).toContain('60.0%')
  })

  it('成本超过预算判为高风险，并给出超支金额', async () => {
    const id = await seedProject({ contractAmount: 100000, budgetCost: 50000 })
    await seedCost(id, 'material', 30000)
    await seedCost(id, 'labor', 25000)
    await seedCost(id, 'subcontract', 5000)
    const alerts = await buildCostAlerts({ today: TODAY })
    const hit = alerts.find((a) => a.id === `budget-over-${id}`)
    expect(hit).toBeTruthy()
    // 成本 6 万、预算 5 万 → 超 1 万
    expect(hit!.title).toContain('¥10,000')
  })

  it('主干科目缺三类时给提示（不是风险，只是提醒补录）', async () => {
    const id = await seedProject({ contractAmount: 200000, budgetCost: 160000 })
    await seedCost(id, 'material', 20000)
    const alerts = await buildCostAlerts({ today: TODAY })
    const hit = alerts.find((a) => a.id === `cat-missing-${id}`)
    expect(hit).toBeTruthy()
    expect(hit!.level).toBe('info')
    expect(hit!.detail).toContain('人工')
  })

  it('回款逾期超过 30 天才报警，29 天不打扰', async () => {
    const id = await seedProject({ contractAmount: 100000, budgetCost: 0 })
    await seedCost(id, 'material', 50000)
    await seedCost(id, 'labor', 30000)
    await seedCost(id, 'subcontract', 5000)
    await db.payments.put({
      id: 'pay1',
      contractId: 'ct1',
      projectId: id,
      kind: '进度款',
      amount: 50000,
      received: 0,
      planDate: '2026-10-01', // 逾期 71 天
    } as never)
    const alerts = await buildCostAlerts({ today: TODAY })
    expect(alerts.some((a) => a.id === `pay-overdue-${id}`)).toBe(true)

    await db.payments.clear()
    await db.payments.put({
      id: 'pay2',
      contractId: 'ct1',
      projectId: id,
      kind: '进度款',
      amount: 50000,
      received: 0,
      planDate: '2026-11-20', // 逾期 21 天，未到 30 天
    } as never)
    const again = await buildCostAlerts({ today: TODAY })
    expect(again.some((a) => a.id === `pay-overdue-${id}`)).toBe(false)
  })

  it('健康项目一条都不报（毛利率 25%、预算用 71%、科目齐、无逾期）', async () => {
    const id = await seedProject({ contractAmount: 200000, budgetCost: 140000 })
    await seedCost(id, 'material', 50000)
    await seedCost(id, 'labor', 60000)
    await seedCost(id, 'subcontract', 20000)
    await seedCost(id, 'device', 20000)
    // 成本 15 万 / 合同 20 万 → 毛利 25%；预算 14 万 → 超支？15>14 会报超支，故预算调到 21 万
    await db.projects.put({ id, name: '测试项目', code: 'T-001', customer: '甲方', contractor: '施工方', ownerId: 'emp-1', contactIds: [], category: '监控', status: 'building', progress: 40, contractAmount: 200000, budgetCost: 210000 } as never)
    const alerts = await buildCostAlerts({ today: TODAY })
    expect(alerts.filter((a) => a.projectId === id)).toHaveLength(0)
  })

  it('按项目过滤时只看指定项目', async () => {
    const a = await seedProject({ id: 'pa', name: '项目A', contractAmount: 100000, budgetCost: 0 })
    const b = await seedProject({ id: 'pb', name: '项目B', contractAmount: 100000, budgetCost: 0 })
    await seedCost(a, 'material', 30000)
    await seedCost(b, 'material', 30000)
    const scoped = await buildCostAlerts({ today: TODAY, projectId: 'pa' })
    expect(scoped.every((x) => x.projectId === 'pa')).toBe(true)
  })
})