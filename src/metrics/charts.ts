/**
 * 图表统计纯函数：全部基于「筛选后的数据集」计算（P0-3 二次质检修复）
 * 与 services 层的全量统计不同，这里的入参都是 BiDataset 里已经过
 * 项目 / 客户 / 状态 / 人员 / 日期 五维筛选收敛后的数组。
 */
import { n2 } from '@/utils'
import type { DailyReport, Device, Employee, Material, Project, ProjectCost } from '@/models'

export interface ChartProjectStat {
  total: number
  building: number
  accepting: number
  delayed: number
  planning: number
  completed: number
  totalAmount: number
}

function fmtDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function today(): string {
  return fmtDate(new Date())
}

/** 项目是否延期（计划结束已过且未完成/未归档）——口径与 projectService.isDelayed 一致 */
export function isDelayedProject(p: Project): boolean {
  if (p.status === 'completed' || p.status === 'archived') return false
  return !!p.endDate && p.endDate < today()
}

/** 项目状态分布（含延期口径），入参为筛选后的项目集 */
export function projectStats(projects: Project[]): ChartProjectStat {
  return {
    total: projects.length,
    building: projects.filter((p) => p.status === 'building').length,
    accepting: projects.filter((p) => p.status === 'accepting').length,
    delayed: projects.filter((p) => isDelayedProject(p)).length,
    planning: projects.filter((p) => p.status === 'planning').length,
    completed: projects.filter((p) => p.status === 'completed').length,
    totalAmount: projects.reduce((a, b) => a + b.contractAmount, 0),
  }
}

/** 近 N 天每日工时趋势，入参为筛选后的日报集 */
export function hoursTrend(reports: DailyReport[], days = 14): { date: string; hours: number }[] {
  const map = new Map<string, number>()
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date()
    d.setDate(d.getDate() - i)
    map.set(fmtDate(d), 0)
  }
  const since = [...map.keys()][0] ?? ''
  reports.filter((r) => r.date >= since).forEach((r) => {
    map.set(r.date, (map.get(r.date) ?? 0) + r.hours)
  })
  return [...map.entries()].map(([date, hours]) => ({ date, hours }))
}

/** 人员工时排行，入参为筛选后的员工集与日报集 */
export function workRanking(
  employees: Employee[],
  reports: DailyReport[],
  limit = 10,
): { id: string; name: string; hours: number; cost: number; department: string; avatarHue: number }[] {
  const map = new Map<string, number>()
  reports.forEach((r) => map.set(r.employeeId, (map.get(r.employeeId) ?? 0) + r.hours))
  return employees
    .map((e) => {
      const hours = map.get(e.id) ?? 0
      return {
        id: e.id,
        name: e.name,
        hours,
        cost: hours * (e.hourRate ?? 0),
        department: e.department,
        avatarHue: e.avatarHue ?? 0,
      }
    })
    .sort((a, b) => b.hours - a.hours)
    .slice(0, limit)
}

/** 项目利润排行，入参为筛选后的项目集与成本集 */
export function profitRanking(
  projects: Project[],
  costs: ProjectCost[],
): { id: string; name: string; income: number; cost: number; profit: number; margin: number }[] {
  const byProject = new Map<string, number>()
  costs.forEach((c) => byProject.set(c.projectId, (byProject.get(c.projectId) ?? 0) + c.amount))
  return projects
    .map((p) => {
      const total = byProject.get(p.id) ?? 0
      const profit = p.contractAmount - total
      return {
        id: p.id,
        name: p.name,
        income: p.contractAmount,
        cost: n2(total),
        profit: n2(profit),
        margin: p.contractAmount ? n2((profit / p.contractAmount) * 100) : 0,
      }
    })
    .sort((a, b) => b.profit - a.profit)
}

/** 物资库存总览，入参为筛选后的材料集 */
export function materialOverview(
  materials: Material[],
): { sku: number; quantity: number; value: number; low: number; byCategory: { name: string; value: number }[] } {
  return {
    sku: materials.length,
    quantity: materials.reduce((a, m) => a + m.stock, 0),
    value: materials.reduce((a, m) => a + m.stock * m.unitPrice, 0),
    low: materials.filter((m) => m.stock <= m.safeStock).length,
    byCategory: Object.entries(
      materials.reduce<Record<string, number>>((acc, m) => {
        acc[m.category] = (acc[m.category] ?? 0) + m.stock * m.unitPrice
        return acc
      }, {}),
    ).map(([name, value]) => ({ name, value })),
  }
}

/** 设备状态统计，入参为筛选后的设备集 */
export function deviceStats(devices: Device[]): { total: number; byStatus: Record<string, number>; value: number; fault: number } {
  const byStatus: Record<string, number> = {}
  devices.forEach((d) => (byStatus[d.status] = (byStatus[d.status] ?? 0) + 1))
  return {
    total: devices.length,
    byStatus,
    /* 历史设备没有填价格：undefined 参与加法会把整列资产算成 NaN */
    value: devices.reduce((a, d) => a + (Number(d.price) || 0), 0),
    fault: devices.filter((d) => d.status === 'fault').length,
  }
}
