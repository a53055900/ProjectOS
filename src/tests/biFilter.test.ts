import { describe, expect, it, beforeEach } from 'vitest'
import { db } from '@/database'
import { loadBiDataset, filterProjects, filterReports, filterCosts, filterTasks, filterDevices } from '@/composables/useBiDataset'
import { byProject, byTime, companyOverview, grainKey } from '@/metrics/company'
import { getSourceRoute, hasSourceRoute } from '@/utils/navigation'
import type { BiFilterState } from '@/stores/biFilter'

const NONE: BiFilterState = {
  projectIds: [],
  employeeIds: [],
  customerIds: [],
  dateStart: '',
  dateEnd: '',
  statuses: [],
}

const base = {
  name: '基类',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
}

async function seed() {
  await db.projects.bulkAdd([
    { ...base, id: 'p1', code: 'A1', name: '项目一', status: 'building', customerId: 'c1', customer: '甲单位', contractAmount: 1000, budgetCost: 600, progress: 50, startDate: '2026-01-01', endDate: '2026-06-30', ownerId: 'e1' } as never,
    { ...base, id: 'p2', code: 'A2', name: '项目二', status: 'planning', customerId: 'c2', customer: '乙单位', contractAmount: 2000, budgetCost: 900, progress: 10, startDate: '2026-01-01', endDate: '2026-12-31', ownerId: 'e1' } as never,
  ])
  await db.employees.bulkAdd([
    { ...base, id: 'e1', name: '张工', hourRate: 100, projectIds: ['p1'], department: '施工', position: '工长', status: 'active' } as never,
    { ...base, id: 'e2', name: '李工', hourRate: 80, projectIds: ['p2'], department: '施工', position: '工人', status: 'active' } as never,
  ])
  await db.costs.bulkAdd([
    { ...base, id: 'c-1', projectId: 'p1', category: 'labor', amount: 200, date: '2026-02-01', sourceType: 'manual' } as never,
    { ...base, id: 'c-2', projectId: 'p2', category: 'material', amount: 500, date: '2026-03-01', sourceType: 'manual' } as never,
  ])
  await db.reports.bulkAdd([
    { ...base, id: 'r1', projectId: 'p1', employeeId: 'e1', date: '2026-02-10', hours: 8, weather: '晴', content: 'x' } as never,
    { ...base, id: 'r2', projectId: 'p2', employeeId: 'e2', date: '2026-03-10', hours: 6, weather: '晴', content: 'y' } as never,
  ])
  await db.tasks.bulkAdd([
    { ...base, id: 't1', projectId: 'p1', ownerId: 'e1', title: '任务一', status: 'doing', dueDate: '2026-02-01', priority: 'high' } as never,
    { ...base, id: 't2', projectId: 'p2', ownerId: 'e2', title: '任务二', status: 'done', dueDate: '2026-03-01', priority: 'low' } as never,
  ])
  await db.devices.bulkAdd([
    { ...base, id: 'd1', projectId: 'p1', name: '设备一', status: 'idle', price: 500 } as never,
    { ...base, id: 'd2', projectId: 'p2', name: '设备二', status: 'fault', price: 800 } as never,
  ])
}

describe('BI 筛选维度：字段来自现有模型', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
    await seed()
  })

  it('按项目收敛 projects', async () => {
    const r = await filterProjects({ ...NONE, projectIds: ['p1'] })
    expect(r.map((p) => p.id)).toEqual(['p1'])
  })

  it('按客户收敛 projects', async () => {
    const r = await filterProjects({ ...NONE, customerIds: ['c2'] })
    expect(r.map((p) => p.id)).toEqual(['p2'])
  })

  it('按状态收敛 projects', async () => {
    const r = await filterProjects({ ...NONE, statuses: ['building'] })
    expect(r.map((p) => p.id)).toEqual(['p1'])
  })

  it('按项目 + 员工收敛 reports', async () => {
    const r = await filterReports({ ...NONE, projectIds: ['p1'], employeeIds: ['e1'] })
    expect(r.map((x) => x.id)).toEqual(['r1'])
  })

  it('按日期区间收敛 reports', async () => {
    const r = await filterReports({ ...NONE, dateStart: '2026-03-01', dateEnd: '2026-03-31' })
    expect(r.map((x) => x.id)).toEqual(['r2'])
  })

  it('按项目收敛 costs', async () => {
    const r = await filterCosts({ ...NONE, projectIds: ['p1'] })
    expect(r.map((c) => c.id)).toEqual(['c-1'])
  })

  it('按项目/负责人收敛 tasks', async () => {
    const r = await filterTasks({ ...NONE, projectIds: ['p2'], employeeIds: ['e2'] })
    expect(r.map((t) => t.id)).toEqual(['t2'])
  })

  it('项目状态维度经有效项目集级联收敛 tasks', async () => {
    const r = await filterTasks({ ...NONE, statuses: ['planning'] })
    expect(r.map((t) => t.id)).toEqual(['t2'])
  })

  it('项目状态维度不误伤设备状态（级联到项目集）', async () => {
    const r = await filterDevices({ ...NONE, statuses: ['building'] })
    expect(r.map((d) => d.id)).toEqual(['d1'])
  })

  it('员工维度收敛 employees，日报同步收敛', async () => {
    const d = await loadBiDataset({ ...NONE, employeeIds: ['e1'] })
    expect(d.employees.map((e) => e.id)).toEqual(['e1'])
    expect(d.reports.map((r) => r.id)).toEqual(['r1'])
  })

  it('按项目收敛 devices，未归属项目的设备被排除', async () => {
    await db.devices.add({ ...base, id: 'd3', name: '无项目设备', status: 'idle', price: 100 } as never)
    const r = await filterDevices({ ...NONE, projectIds: ['p1'] })
    expect(r.map((d) => d.id)).toEqual(['d1'])
  })

  it('空筛选返回全量', async () => {
    const d = await loadBiDataset(NONE)
    expect(d.projects).toHaveLength(2)
    expect(d.employees).toHaveLength(2)
    expect(d.reports).toHaveLength(2)
    expect(d.costs).toHaveLength(2)
    expect(d.tasks).toHaveLength(2)
    expect(d.devices).toHaveLength(2)
  })
})

describe('聚合函数接受可选筛选范围（向后兼容）', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
    await seed()
  })

  it('byProject 全量与限定 p1 的行数不同', async () => {
    const all = await byProject()
    const scoped = await byProject({ projects: (await filterProjects({ ...NONE, projectIds: ['p1'] })) })
    expect(all).toHaveLength(2)
    expect(scoped).toHaveLength(1)
    expect(scoped[0]!.id).toBe('p1')
  })

  it('byProject 限定的实际成本只统计范围内成本', async () => {
    const scoped = await byProject({ projects: (await filterProjects({ ...NONE, projectIds: ['p1'] })) })
    expect(scoped[0]!.actualCost).toBe(200)
  })

  it('byTime 受范围约束', async () => {
    const all = await byTime('month')
    const partial = await byTime('month', { reports: (await filterReports({ ...NONE, projectIds: ['p1'] })) })
    expect(all).toHaveLength(2)
    expect(partial).toHaveLength(2)
    expect(partial.find((r) => r.key === '2026-02')!.hours).toBe(8)
    expect(partial.find((r) => r.key === '2026-03')!.hours).toBe(0)

    const scoped = await byTime('month', {
      reports: (await filterReports({ ...NONE, projectIds: ['p1'] })),
      costs: (await filterCosts({ ...NONE, projectIds: ['p1'] })),
    })
    expect(scoped).toHaveLength(1)
    expect(scoped[0]!.hours).toBe(8)
    expect(scoped[0]!.cost).toBe(200)
  })

  it('companyOverview 范围收缩后金额同步下降', async () => {
    const all = await companyOverview()
    const scoped = await companyOverview({ projects: (await filterProjects({ ...NONE, projectIds: ['p1'] })) })
    expect(all.amount.contract).toBe(3000)
    expect(scoped.amount.contract).toBe(1000)
  })

  it('grainKey 各粒度输出稳定', () => {
    expect(grainKey('2026-02-10', 'month')).toBe('2026-02')
    expect(grainKey('2026-02-10', 'quarter')).toBe('2026-Q1')
    expect(grainKey('2026-02-10', 'year')).toBe('2026')
  })
})

describe('成本来源钻取映射（utils/navigation）', () => {
  it('单据类来源能定位到对应业务模块路由', () => {
    expect(hasSourceRoute('report')).toBe(true)
    expect(getSourceRoute('report', 'r1')).toEqual({ path: '/reports', query: { reportId: 'r1' } })
    expect(getSourceRoute('issue', 'i1').path).toBe('/issues')
  })

  it('manual（手工录入）不可下钻；缺参时返回空路由', () => {
    expect(hasSourceRoute('manual')).toBe(false)
    expect(hasSourceRoute(undefined)).toBe(false)
    expect(getSourceRoute('manual', 'x')).toEqual({ path: '' })
    expect(getSourceRoute(undefined, 'x')).toEqual({ path: '' })
  })
})
