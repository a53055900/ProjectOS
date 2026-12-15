import { db } from '@/database'
import { projectService } from './projectService'
import { toolService } from './toolService'
import { materialService } from './materialService'
import { delayService } from './delayService'
import { isOverdue, TODAY } from '@/utils'
import { hideDemoEnabled, isDemoId } from '@/utils/demoData'
import type { Priority, TodoItem } from '@/models'

export interface DashboardData {
  stats: {
    total: number
    building: number
    accepting: number
    delayed: number
    totalAmount: number
    totalHours: number
    openIssues: number
    lowStock: number
  }
  today: {
    tasks: number
    workers: number
    doneTasks: number
    openIssues: number
    missingReports: number
    overdueTools: number
  }
  finance: {
    contract: number
    cost: number
    profit: number
    profitRate: number
    received: number
    receivable: number
    /** 设备/材料类成本（设备毛利口径的成本侧） */
    deviceCost: number
    /** 人工/分包/机械等施工类成本（施工毛利口径的成本侧） */
    buildCost: number
    /** 四类成本覆盖情况：人工 / 材料 / 设备 / 分包 */
    costBuckets: { key: string; label: string; amount: number }[]
    /** 已录入的类别数（0–4） */
    covered: number
    /** 还没录的类别名 */
    missing: string[]
    /** 覆盖 ≥3 类视为基本完整 */
    complete: boolean
  }
  receivables: {
    /** 已逾期未收 */
    overdue: number
    /** 今日到期 */
    dueToday: number
    /** 质保金待收回 */
    warranty: number
    /** 最近 5 笔待收（按计划收款日） */
    upcoming: { id: string; projectId: string; kind: string; planDate: string; amount: number; received: number }[]
  }
  device: {
    total: number
    installed: number
    faulty: number
    debugged: number
  }
  material: {
    total: number
    lowStock: number
    monthOut: number
    monthOutAmount: number
  }
  /** 演示数据：有多少个项目、当前是否已隐藏 */
  demo: { projects: number; hidden: boolean }
  trend: { date: string; hours: number }[]
  statusDist: { name: string; value: number }[]
}

export const dashboardService = {
  /** 工作台总览 */
  async overview(): Promise<DashboardData> {
    let [stats, tasks, reports, issues, projects, devices, costs, materials, stockTx, payments] = await Promise.all([
      projectService.stats(),
      db.tasks.toArray(),
      db.reports.toArray(),
      db.issues.toArray(),
      projectService.list(),
      db.devices.toArray(),
      db.costs.toArray(),
      db.materials.toArray(),
      db.stockTx.toArray(),
      db.payments.toArray(),
    ])
    // 演示数据隔离：打开开关后，demo- 项目及其关联记录不进任何统计
    const demoProjectIds = new Set(projects.filter((p) => isDemoId(p.id)).map((p) => p.id))
    const demoProjects = demoProjectIds.size
    const demoHidden = hideDemoEnabled()
    if (demoHidden && demoProjects > 0) {
      const keep = (row: { projectId?: string }) => !demoProjectIds.has(String(row.projectId ?? ''))
      projects = projects.filter((p) => !demoProjectIds.has(p.id))
      tasks = tasks.filter(keep)
      reports = reports.filter(keep)
      issues = issues.filter(keep)
      devices = devices.filter(keep)
      costs = costs.filter(keep)
      materials = materials.filter(keep)
      stockTx = stockTx.filter(keep)
      payments = payments.filter(keep)
      stats = {
        total: projects.length,
        building: projects.filter((p) => p.status === 'building').length,
        accepting: projects.filter((p) => p.status === 'accepting').length,
        delayed: projects.filter((p) => projectService.isDelayed(p)).length,
        planning: projects.filter((p) => p.status === 'planning').length,
        completed: projects.filter((p) => p.status === 'completed').length,
        totalAmount: projects.reduce((a, p) => a + (p.contractAmount ?? 0), 0),
      }
    }

    const today = TODAY()
    const monthStart = today.slice(0, 7) + '-01'
    const monthOutTx = stockTx.filter((t) => ['out','issue'].includes(t.type) && t.date >= monthStart && t.date <= today && t.origin !== 'void')
    const todayReports = reports.filter((r) => r.date === today)
    const [lowStock, overdueTools, missingReports] = await Promise.all([
      materialService.lowStock(),
      toolService.overdue(),
      (async () => {
        const emps = await db.employees.toArray()
        const submitted = new Set(todayReports.map((r) => r.employeeId))
        const activeIds = new Set(projects.filter((p) => p.status === 'building').map((p) => p.id))
        return emps.filter(
          (e) => e.status === 'active' && !submitted.has(e.id) && e.projectIds.some((p) => activeIds.has(p)),
        )
      })(),
    ])

    const trendMap = new Map<string, number>()
    for (let i = 13; i >= 0; i--) {
      const d = new Date()
      d.setDate(d.getDate() - i)
      trendMap.set(d.toISOString().slice(0, 10), 0)
    }
    reports.forEach((r) => {
      if (trendMap.has(r.date)) trendMap.set(r.date, (trendMap.get(r.date) ?? 0) + r.hours)
    })

    const statusDist = [
      { name: '施工中', value: stats.building },
      { name: '待验收', value: stats.accepting },
      { name: '筹备中', value: stats.planning },
      { name: '已验收', value: stats.completed },
    ]

    return {
      stats: {
        total: stats.total,
        building: stats.building,
        accepting: stats.accepting,
        delayed: stats.delayed,
        totalAmount: stats.totalAmount,
        totalHours: reports.reduce((a, r) => a + r.hours, 0),
        openIssues: issues.filter((i) => i.status !== 'closed').length,
        lowStock: lowStock.length,
      },
      today: {
        tasks: tasks.filter((t) => (t.dueDate === today || t.status === 'doing') && t.status !== 'done').length,
        workers: new Set(todayReports.map((r) => r.employeeId)).size,
        doneTasks: tasks.filter((t) => t.status === 'done' && t.actualEndDate === today).length,
        openIssues: issues.filter((i) => i.status === 'open' || i.status === 'processing').length,
        missingReports: missingReports.length,
        overdueTools: overdueTools.length,
      },
      finance: (() => {
        const contract = stats.totalAmount
        const cost = costs.reduce((a, c) => a + c.amount, 0)
        const profit = contract - cost
        const profitRate = contract > 0 ? Math.round((profit / contract) * 1000) / 10 : 0
        const received = payments.reduce((a, p) => a + (p.received || 0), 0)
        const deviceCost = costs
          .filter((c) => ['device', 'material', 'tool', 'transport'].includes(c.category))
          .reduce((a, c) => a + c.amount, 0)
        const buildCost = costs
          .filter((c) => ['labor', 'subcontract', 'travel', 'lodging', 'other'].includes(c.category))
          .reduce((a, c) => a + c.amount, 0)
        // 四类成本覆盖：哪类为 0，利润就只能当参考
        const sumCat = (cats: string[]) =>
          costs.filter((c) => cats.includes(c.sourceType === 'laborEntry' ? 'subcontract' : c.category)).reduce((a, c) => a + c.amount, 0)
        const costBuckets = [
          { key: 'labor', label: '人工', amount: sumCat(['labor']) },
          { key: 'material', label: '材料', amount: sumCat(['material', 'tool']) },
          { key: 'device', label: '设备', amount: sumCat(['device']) },
          { key: 'subcontract', label: '分包', amount: sumCat(['subcontract']) },
        ]
        const covered = costBuckets.filter((b) => b.amount > 0).length
        const missing = costBuckets.filter((b) => b.amount <= 0).map((b) => b.label)
        return {
          contract, cost, profit, profitRate, received, receivable: contract - received,
          deviceCost, buildCost,
          costBuckets, covered, missing, complete: covered >= 3,
        }
      })(),
      receivables: (() => {
        const open = payments.filter((p) => (p.received || 0) < p.amount)
        const today2 = today
        const overdue = open.filter((p) => p.planDate && p.planDate < today2)
        const dueToday = open.filter((p) => p.planDate === today2)
        const warranty = open.filter((p) => p.kind === 'warranty')
        const sum = (arr: typeof open, key: 'amount' | 'received' = 'amount') =>
          arr.reduce((a, p) => a + ((p[key] || 0) - (key === 'amount' ? (p.received || 0) : 0)), 0)
        return {
          overdue: sum(overdue),
          dueToday: sum(dueToday),
          warranty: sum(warranty),
          upcoming: open
            .slice()
            .sort((a, b) => (a.planDate || '').localeCompare(b.planDate || ''))
            .slice(0, 5)
            .map((p) => ({ id: p.id, projectId: p.projectId, kind: p.kind, planDate: p.planDate, amount: p.amount, received: p.received || 0 })),
        }
      })(),
      device: {
        total: devices.length,
        installed: devices.filter((d) => ['installed', 'debugging', 'accepted'].includes(d.status)).length,
        debugged: devices.filter((d) => ['debugging', 'accepted'].includes(d.status)).length,
        faulty: devices.filter((d) => d.status === 'fault').length,
      },
      material: {
        total: materials.length,
        lowStock: lowStock.length,
        monthOut: monthOutTx.reduce((a, t) => a + t.quantity, 0),
        monthOutAmount: monthOutTx.reduce((a, t) => a + t.quantity * t.unitPrice, 0),
      },
      demo: { projects: demoProjects, hidden: demoHidden },
      trend: [...trendMap.entries()].map(([date, hours]) => ({ date, hours })),
      statusDist,
    }
  },

  /** 自动生成待办中心 */
  async todos(): Promise<TodoItem[]> {
    const [projects, tasks, issues, reports, materials, loans, emps, delays] = await Promise.all([
      projectService.list(),
      db.tasks.toArray(),
      db.issues.toArray(),
      db.reports.where('date').equals(TODAY()).toArray(),
      db.materials.toArray(),
      db.toolLoans.toArray(),
      db.employees.toArray(),
      delayService.list(),
    ])
    const out: TodoItem[] = []
    const today = TODAY()
    const submitted = new Set(reports.map((r) => r.employeeId))
    const activeIds = new Set(projects.filter((p) => p.status === 'building').map((p) => p.id))

    projects.forEach((p) => {
      if (projectService.isDelayed(p)) {
        out.push({
          id: `td_delay_${p.id}`,
          kind: 'projectDelay',
          title: `${p.name} 已延期`,
          desc: `计划结束 ${p.endDate}，已超期 ${Math.abs(new Date().getTime() - new Date(p.endDate).getTime()) / 86400000 | 0} 天`,
          priority: 'high',
          projectId: p.id,
          route: `/projects/${p.id}`,
        })
      }
      if (p.status === 'accepting') {
        out.push({
          id: `td_acc_${p.id}`,
          kind: 'acceptancePending',
          title: `${p.name} 待验收`,
          desc: `进度 ${p.progress}%，等待甲方验收确认`,
          priority: 'medium',
          projectId: p.id,
          route: `/projects/${p.id}?tab=acceptance`,
        })
      }
    })

    const projName = new Map(projects.map((p) => [p.id, p.name]))
    delays
      .filter((d) => d.status === 'pending')
      .slice(0, 8)
      .forEach((d) => {
        out.push({
          id: `td_delay_${d.id}`,
          kind: 'delayPending',
          title: `延期待审批：${projName.get(d.projectId) ?? d.projectId}`,
          desc: `申请顺延 ${d.days} 天（原计划 ${d.planEndDate} → ${d.expectEndDate}）`,
          priority: 'medium',
          projectId: d.projectId,
          route: `/projects/${d.projectId}?tab=delay`,
        })
      })

    tasks
      .filter((t) => t.status !== 'done' && t.status !== 'canceled' && isOverdue(t.dueDate))
      .slice(0, 8)
      .forEach((t) => {
        out.push({
          id: `td_task_${t.id}`,
          kind: 'taskDue',
          title: `任务逾期：${t.name}`,
          desc: `计划完成 ${t.dueDate} · 当前进度 ${t.progress}%`,
          priority: t.priority as Priority,
          projectId: t.projectId,
          date: t.dueDate,
          route: `/projects/${t.projectId}?tab=task`,
        })
      })

    issues
      .filter((i) => i.status === 'open' || i.status === 'processing')
      .slice(0, 8)
      .forEach((i) => {
        out.push({
          id: `td_issue_${i.id}`,
          kind: 'issueOpen',
          title: `问题待处理：${i.title}`,
          desc: `发现于 ${i.foundAt} · ${i.status === 'open' ? '待处理' : '处理中'}`,
          priority: i.priority,
          projectId: i.projectId,
          date: i.foundAt,
          route: `/projects/${i.projectId}?tab=issue`,
        })
      })

    emps
      .filter((e) => e.status === 'active' && !submitted.has(e.id) && e.projectIds.some((p) => activeIds.has(p)))
      .slice(0, 10)
      .forEach((e) => {
        out.push({
          id: `td_report_${e.id}`,
          kind: 'reportMissing',
          title: `${e.name} 今日日报未提交`,
          desc: [e.department,e.position].filter(Boolean).join(' · ') || '请核对今日施工记录',
          priority: 'medium',
          date: today,
          route: '/reports',
        })
      })

    materials
      .filter((m) => m.stock <= m.safeStock)
      .slice(0, 8)
      .forEach((m) => {
        out.push({
          id: `td_stock_${m.id}`,
          kind: 'stockLow',
          title: `库存不足：${m.name}`,
          desc: `当前 ${m.stock}${m.unit} · 安全库存 ${m.safeStock}${m.unit}`,
          priority: m.stock === 0 ? 'high' : 'medium',
          route: '/materials',
        })
      })

    loans
      .filter((l) => !l.actualReturnAt && isOverdue(l.expectReturnAt))
      .slice(0, 8)
      .forEach((l) => {
        out.push({
          id: `td_tool_${l.id}`,
          kind: 'toolOverdue',
          title: `工具超期未归还`,
          desc: `借用于 ${l.borrowAt} · 应还 ${l.expectReturnAt}`,
          priority: 'low',
          projectId: l.projectId,
          date: l.expectReturnAt,
          route: '/tools',
        })
      })

    const order: Record<Priority, number> = { high: 0, medium: 1, low: 2 }
    return out.sort((a, b) => order[a.priority] - order[b.priority])
  },
}
