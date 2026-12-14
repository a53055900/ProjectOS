import { db } from '@/database'
import { rateOf } from '@/automation/rules'
import { computeAutoProgress } from '@/automation/rules'
import { clamp, daysLeft, isOverdue, n2, TODAY } from '@/utils'
import type { CostCategory } from '@/models'
import { cmpText } from '@/utils/sort'

/** 项目驾驶舱：全部指标由业务数据自动推导，无一项需要人工填写 */

export interface LaborRow {
  employeeId: string
  name: string
  hours: number
  cost: number
  days: number
}

export interface ProjectMetrics {
  projectId: string
  /* 金额 */
  contractAmount: number
  budgetCost: number
  actualCost: number
  forecastCost: number
  actualProfit: number
  forecastProfit: number
  margin: number
  costDeviation: number
  costByCategory: Record<CostCategory, number>
  /* 回款 */
  receivable: number
  received: number
  outstanding: number
  /* 进度 */
  progress: number
  autoProgress: number
  plannedProgress: number
  progressDeviation: number
  phases: { id: string; name: string; progress: number; status: string; weight: number }[]
  /* 人员 */
  memberCount: number
  totalHours: number
  monthHours: number
  laborCost: number
  laborRows: LaborRow[]
  /* 设备 */
  device: {
    planQty: number
    arrivedQty: number
    installedQty: number
    debuggedQty: number
    acceptedQty: number
    faultQty: number
    arrivedRate: number
    installedRate: number
    debuggedRate: number
    acceptedRate: number
    totalValue: number
    criticalShortage: { name: string; rate: number }[]
  }
  /* 材料 */
  material: {
    planQty: number
    purchasedQty: number
    usedQty: number
    usedAmount: number
    remainingQty: number
  }
  /* 施工量（P0-9：一次录入驱动施工完成率） */
  work: {
    total: number
    monthQty: number
    rows: { bomId?: string; name: string; unit: string; planQty: number; doneQty: number; rate: number }[]
  }
  /* 问题 / 风险 */
  issue: { total: number; open: number; closed: number; high: number; overdue: number }
  risk: { total: number; open: number; high: number }
  /* 任务 */
  task: { total: number; done: number; overdue: number }
  /* 健康度 */
  health: 'normal' | 'watch' | 'risk' | 'severe'
  healthScore: number
  remainDays: number | null
}

const EMPTY_COST = {} as Record<CostCategory, number>

export async function projectMetrics(projectId: string): Promise<ProjectMetrics | null> {
  const project = await db.projects.get(projectId)
  if (!project) return null

  const [costs, reports, emps, tasks, devices, bomItems, issues, risks, txs, materials, payments, workQty] =
    await Promise.all([
      db.costs.where('projectId').equals(projectId).toArray(),
      db.reports.where('projectId').equals(projectId).toArray(),
      db.employees.toArray(),
      db.tasks.where('projectId').equals(projectId).toArray(),
      db.devices.where('projectId').equals(projectId).toArray(),
      db.bomItems.where('projectId').equals(projectId).toArray(),
      db.issues.where('projectId').equals(projectId).toArray(),
      db.risks.where('projectId').equals(projectId).toArray(),
      db.stockTx.toArray(),
      db.materials.toArray(),
      db.payments.where('projectId').equals(projectId).toArray(),
      db.workQty.where('projectId').equals(projectId).toArray(),
    ])

  /* ---------------- 成本 ---------------- */
  const costByCategory = costs.reduce((acc, c) => {
    acc[c.category] = (acc[c.category] ?? 0) + c.amount
    return acc
  }, { ...EMPTY_COST } as Record<CostCategory, number>)
  const actualCost = n2(costs.reduce((a, c) => a + c.amount, 0))
  const contractAmount = project.contractAmount ?? 0
  const budgetCost = project.budgetCost ?? 0
  const progress = project.progress ?? 0
  // 完工估算：实际成本 / 进度（进度过低时用预算兜底，避免数值爆炸）
  const forecastCost = progress >= 5 ? n2(actualCost / (progress / 100)) : budgetCost || actualCost
  const actualProfit = n2(contractAmount - actualCost)
  const forecastProfit = n2(contractAmount - forecastCost)
  const margin = contractAmount ? n2((actualProfit / contractAmount) * 100) : 0
  const costDeviation = budgetCost ? n2(budgetCost - actualCost) : 0

  /* ---------------- 回款 ---------------- */
  const receivable = n2(payments.reduce((a, p) => a + p.amount, 0))
  const received = n2(payments.reduce((a, p) => a + p.received, 0))

  /* ---------------- 进度 ---------------- */
  const autoProgress = project.autoProgress ?? (await computeAutoProgress(projectId))
  const start = new Date(project.startDate).getTime()
  const end = new Date(project.endDate).getTime()
  const now = Date.now()
  const plannedProgress = end > start ? clamp(n2(((now - start) / (end - start)) * 100)) : 0
  const liveTasks = tasks.filter((t) => t.status !== 'canceled')

  /* ---------------- 人员 ---------------- */
  const rateMap = new Map(emps.map((e) => [e.id, e.hourRate]))
  const nameMap = new Map(emps.map((e) => [e.id, e.name]))
  const laborAgg = new Map<string, { hours: number; cost: number; days: Set<string> }>()
  const month = TODAY().slice(0, 7)
  let monthHours = 0
  for (const r of reports) {
    const rate = rateMap.get(r.employeeId) ?? project.hourRate ?? 0
    const cur = laborAgg.get(r.employeeId) ?? { hours: 0, cost: 0, days: new Set<string>() }
    cur.hours += r.hours || 0
    cur.cost += (r.hours || 0) * rate
    cur.days.add(r.date)
    laborAgg.set(r.employeeId, cur)
    if ((r.date ?? '').slice(0, 7) === month) monthHours += r.hours || 0
  }
  const laborRows: LaborRow[] = [...laborAgg.entries()]
    .map(([id, v]) => ({ employeeId: id, name: nameMap.get(id) ?? '未知', hours: n2(v.hours), cost: n2(v.cost), days: v.days.size }))
    .sort((a, b) => b.hours - a.hours)
  const totalHours = n2(laborRows.reduce((a, r) => a + r.hours, 0))
  const laborCost = n2(laborRows.reduce((a, r) => a + r.cost, 0))
  const memberCount = new Set<string>([
    ...laborAgg.keys(),
    ...liveTasks.flatMap((t) => [t.ownerId, ...(t.memberIds ?? [])]),
  ]).size

  /* ---------------- 设备 ---------------- */
  const rateList = bomItems.map(rateOf)
  const sum = (k: 'planQty' | 'arrivedQty' | 'installedQty' | 'debuggedQty' | 'acceptedQty') =>
    rateList.reduce((a, r) => a + r[k], 0)
  const pct = (a: number, b: number) => (b > 0 ? n2((a / b) * 100) : 0)
  const planQty = sum('planQty')
  const arrivedQty = sum('arrivedQty')
  const installedQty = sum('installedQty')
  const debuggedQty = sum('debuggedQty')
  const acceptedQty = sum('acceptedQty')
  const criticalShortage = bomItems
    .filter((b) => b.critical)
    .map((b) => ({ name: b.name, rate: rateOf(b).arrived }))
    .filter((x) => x.rate < 80)
    .sort((a, b) => a.rate - b.rate)

  /* ---------------- 材料 ---------------- */
  const projectTx = txs.filter((t) => t.projectId === projectId)
  const usedQty = projectTx.filter((t) => t.type === 'out').reduce((a, t) => a + t.quantity, 0)
  const usedAmount = n2(projectTx.filter((t) => t.type === 'out').reduce((a, t) => a + t.quantity * t.unitPrice, 0))
  const purchasedQty = projectTx.filter((t) => t.type === 'in').reduce((a, t) => a + t.quantity, 0)
  const materialPlan = materials.reduce((a, m) => a + (m.projectId === projectId ? (m.planQty ?? 0) : 0), 0)

  /* ---------------- 施工量（P0-9） ---------------- */
  const bomById = new Map(bomItems.map((b) => [b.id, b]))
  const workAgg = new Map<string, { doneQty: number; unit: string; bomId?: string }>()
  let monthQty = 0
  for (const w of workQty) {
    const b = w.bomItemId ? bomById.get(w.bomItemId) : undefined
    const key = w.bomItemId ?? `name:${w.target ?? '未命名'}`
    const cur = workAgg.get(key) ?? { doneQty: 0, unit: b?.unit ?? w.unit ?? '', bomId: w.bomItemId }
    cur.doneQty += w.quantity || 0
    workAgg.set(key, cur)
    if ((w.date ?? '').slice(0, 7) === month) monthQty += w.quantity || 0
  }
  const workRows = [...workAgg.entries()]
    .map(([key, v]) => {
      const b = v.bomId ? bomById.get(v.bomId) : undefined
      const planQty = b ? b.planQty : 0
      return {
        bomId: v.bomId,
        name: b?.name ?? key.replace(/^name:/, ''),
        unit: v.unit,
        planQty,
        doneQty: n2(v.doneQty),
        rate: planQty > 0 ? n2((v.doneQty / planQty) * 100) : 0,
      }
    })
    .sort((a, b) => b.doneQty - a.doneQty)
  const workTotal = n2(workQty.reduce((a, w) => a + (w.quantity || 0), 0))

  /* ---------------- 问题 / 风险 ---------------- */
  const openIssues = issues.filter((i) => i.status !== 'closed')
  const overdueIssues = openIssues.filter((i) => i.dueDate && isOverdue(i.dueDate))
  const openRisks = risks.filter((r) => r.status !== 'closed')

  /* ---------------- 健康度 ---------------- */
  const progressDeviation = n2(progress - plannedProgress)
  const costBurn = budgetCost > 0 ? n2((actualCost / budgetCost) * 100) : 0
  const remainDays = daysLeft(project.endDate)
  let score = 100
  if (progressDeviation < -10) score -= 20
  else if (progressDeviation < -5) score -= 10
  if (budgetCost > 0 && costBurn - progress > 15) score -= 25
  else if (budgetCost > 0 && costBurn - progress > 8) score -= 12
  if (overdueIssues.length) score -= Math.min(20, overdueIssues.length * 5)
  if (openRisks.filter((r) => r.level === 'high' || r.level === 'severe').length) score -= 15
  if (remainDays !== null && remainDays < 0 && project.status !== 'completed') score -= 20
  else if (remainDays !== null && remainDays <= 7 && progress < 80) score -= 10
  score = clamp(score)
  const health: ProjectMetrics['health'] = score >= 80 ? 'normal' : score >= 60 ? 'watch' : score >= 40 ? 'risk' : 'severe'

  return {
    projectId,
    contractAmount,
    budgetCost,
    actualCost,
    forecastCost: n2(forecastCost),
    actualProfit,
    forecastProfit,
    margin,
    costDeviation,
    costByCategory,
    receivable,
    received,
    outstanding: n2(receivable - received),
    progress,
    autoProgress,
    plannedProgress,
    progressDeviation,
    phases: (project.phases ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      progress: p.progress,
      status: p.status,
      weight: p.weight ?? 10,
    })),
    memberCount,
    totalHours,
    monthHours: n2(monthHours),
    laborCost,
    laborRows,
    device: {
      planQty: planQty || devices.length,
      arrivedQty,
      installedQty,
      debuggedQty,
      acceptedQty,
      faultQty: devices.filter((d) => d.status === 'fault').length,
      arrivedRate: pct(arrivedQty, planQty),
      installedRate: pct(installedQty, planQty),
      debuggedRate: pct(debuggedQty, planQty),
      acceptedRate: pct(acceptedQty, planQty),
      totalValue: n2(devices.reduce((a, d) => a + (d.price || 0), 0)),
      criticalShortage,
    },
    material: {
      planQty: materialPlan,
      purchasedQty,
      usedQty,
      usedAmount,
      remainingQty: Math.max(0, purchasedQty - usedQty),
    },
    work: {
      total: workTotal,
      monthQty: n2(monthQty),
      rows: workRows,
    },
    issue: {
      total: issues.length,
      open: openIssues.length,
      closed: issues.length - openIssues.length,
      high: openIssues.filter((i) => i.priority === 'high').length,
      overdue: overdueIssues.length,
    },
    risk: {
      total: risks.length,
      open: openRisks.length,
      high: openRisks.filter((r) => r.level === 'high' || r.level === 'severe').length,
    },
    task: {
      total: liveTasks.length,
      done: liveTasks.filter((t) => t.status === 'done').length,
      overdue: liveTasks.filter((t) => t.status !== 'done' && isOverdue(t.dueDate)).length,
    },
    health,
    healthScore: score,
    remainDays,
  }
}

/** 人工成本下钻：项目 → 人员 → 日报（P0-7 数据血缘） */
export async function laborDrillDown(projectId: string) {
  const [reports, emps] = await Promise.all([
    db.reports.where('projectId').equals(projectId).toArray(),
    db.employees.toArray(),
  ])
  const rate = new Map(emps.map((e) => [e.id, e.hourRate]))
  const name = new Map(emps.map((e) => [e.id, e.name]))
  return reports
    .filter((r) => r.employeeId)
    .map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      employeeName: name.get(r.employeeId) ?? '未知',
      date: r.date,
      hours: r.hours,
      hourRate: rate.get(r.employeeId) ?? 0,
      cost: n2((r.hours || 0) * (rate.get(r.employeeId) ?? 0)),
      content: r.content,
      location: r.location,
    }))
    .sort((a, b) => cmpText(b.date, a.date))
}

/** 成本下钻：项目 → 分类 → 明细（含来源单据） */
export async function costDrillDown(projectId: string) {
  const costs = await db.costs.where('projectId').equals(projectId).toArray()
  return costs
    .map((c) => ({ ...c, canDrill: !!c.sourceId && !!c.sourceType }))
    .sort((a, b) => cmpText(b.date, a.date))
}
