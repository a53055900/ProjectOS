import { db } from '@/database'
import { isOverdue, n2 } from '@/utils'
import type { Priority } from '@/models'

/** 自动化异常预警（P0-8 / P1-6 / P1-7 / P1-8） */
export interface AlertItem {
  id: string
  kind: 'schedule' | 'cost' | 'purchase' | 'issue' | 'device' | 'progress'
  level: 'warn' | 'risk' | 'severe'
  title: string
  desc: string
  projectId?: string
  projectName?: string
  priority: Priority
  route?: string
}

const CONFIG = {
  /** 成本消耗率高于进度多少个百分点触发 */
  costGap: 10,
  /** 剩余天数低于此值且进度不足触发工期预警 */
  dueSoonDays: 5,
  /** 关键设备到货率低于此值触发采购预警 */
  criticalArriveRate: 80,
  /** 质保到期提醒：到期前 30/60/90 天分级提醒 */
  warrantyWarnDays: 90,
  warrantyRiskDays: 60,
  warrantySevereDays: 30,
  /** 问题逾期天数 */
  issueOverdueDays: 7,
}

export async function collectAlerts(): Promise<AlertItem[]> {
  const [projects, tasks, issues, costs, bomItems, reports, emps, devices] = await Promise.all([
    db.projects.toArray(),
    db.tasks.toArray(),
    db.issues.toArray(),
    db.costs.toArray(),
    db.bomItems.toArray(),
    db.reports.toArray(),
    db.employees.toArray(),
    db.devices.toArray(),
  ])
  const out: AlertItem[] = []
  const today = new Date()
  const dayMs = 86400000

  for (const p of projects) {
    if (p.status === 'completed' || p.status === 'archived') continue
    const projectCost = costs.filter((c) => c.projectId === p.id).reduce((a, c) => a + c.amount, 0)
    const progress = p.progress ?? 0

    /* ① 工期风险（P1-7） */
    const end = new Date(p.endDate).getTime()
    const remain = Math.round((end - today.getTime()) / dayMs)
    if (remain < 0) {
      out.push({
        id: `al_sch_over_${p.id}`,
        kind: 'schedule',
        level: 'severe',
        title: `${p.name} 已超期 ${Math.abs(remain)} 天`,
        desc: `计划结束 ${p.endDate}，当前进度 ${progress}%`,
        projectId: p.id,
        projectName: p.name,
        priority: 'high',
        route: `/projects/${p.id}?tab=overview`,
      })
    } else if (remain <= CONFIG.dueSoonDays && progress < 90) {
      out.push({
        id: `al_sch_${p.id}`,
        kind: 'schedule',
        level: remain <= 2 ? 'risk' : 'warn',
        title: `${p.name} 存在延期风险`,
        desc: `仅剩 ${remain} 天，当前进度 ${progress}%`,
        projectId: p.id,
        projectName: p.name,
        priority: 'high',
        route: `/projects/${p.id}?tab=progress`,
      })
    }

    /* ② 成本超支风险（P1-6） */
    const budget = p.budgetCost ?? 0
    if (budget > 0) {
      const burn = n2((projectCost / budget) * 100)
      const gap = n2(burn - progress)
      if (gap > CONFIG.costGap) {
        out.push({
          id: `al_cost_${p.id}`,
          kind: 'cost',
          level: gap > 25 ? 'severe' : 'risk',
          title: `${p.name} 存在成本超支风险`,
          desc: `预算 ${budget.toLocaleString()} 已消耗 ${burn}%，但进度仅 ${progress}%（偏差 ${gap}%）`,
          projectId: p.id,
          projectName: p.name,
          priority: 'high',
          route: `/projects/${p.id}?tab=cost`,
        })
      }
    }

    /* ③ 采购风险：关键设备到货率不足（P1-8） */
    if (p.status === 'building') {
      const items = bomItems.filter((b) => b.projectId === p.id && b.critical && b.planQty > 0)
      const lack = items
        .map((b) => ({ name: b.name, rate: n2((b.arrivedQty / b.planQty) * 100) }))
        .filter((x) => x.rate < CONFIG.criticalArriveRate)
      if (lack.length) {
        out.push({
          id: `al_pur_${p.id}`,
          kind: 'purchase',
          level: 'risk',
          title: `${p.name} 关键设备到货不足`,
          desc: lack.map((x) => `${x.name} ${x.rate}%`).join(' · '),
          projectId: p.id,
          projectName: p.name,
          priority: 'high',
          route: `/projects/${p.id}?tab=bom`,
        })
      }
    }

    /* ④ 设备四率严重滞后（进度已过半但安装率为 0） */
    const pBom = bomItems.filter((b) => b.projectId === p.id && b.planQty > 0)
    if (p.status === 'building' && progress > 50 && pBom.length) {
      const installRate = n2(
        pBom.reduce((a, b) => a + b.installedQty, 0) / pBom.reduce((a, b) => a + b.planQty, 0) / 1 * 0 +
          (pBom.reduce((a, b) => a + b.installedQty, 0) / pBom.reduce((a, b) => a + b.planQty, 0)) * 100,
      )
      if (installRate < 30) {
        out.push({
          id: `al_dev_${p.id}`,
          kind: 'device',
          level: 'warn',
          title: `${p.name} 安装进度落后`,
          desc: `总体进度 ${progress}%，但设备安装率仅 ${installRate}%`,
          projectId: p.id,
          projectName: p.name,
          priority: 'medium',
          route: `/projects/${p.id}?tab=bom`,
        })
      }
    }
  }

  /* ⑤ 问题逾期未关闭（P0-8） */
  const limit = new Date(today.getTime() - CONFIG.issueOverdueDays * dayMs).toISOString().slice(0, 10)
  issues
    .filter((i) => i.status !== 'closed')
    .forEach((i) => {
      const p = projects.find((x) => x.id === i.projectId)
      if (i.dueDate && isOverdue(i.dueDate)) {
        out.push({
          id: `al_issue_due_${i.id}`,
          kind: 'issue',
          level: 'risk',
          title: `问题已超整改期限：${i.title}`,
          desc: `期限 ${i.dueDate} · ${p?.name ?? ''}`,
          projectId: i.projectId,
          projectName: p?.name,
          priority: i.priority,
          route: `/projects/${i.projectId}?tab=issue`,
        })
      } else if (!i.dueDate && i.foundAt < limit) {
        out.push({
          id: `al_issue_old_${i.id}`,
          kind: 'issue',
          level: 'warn',
          title: `问题超过 ${CONFIG.issueOverdueDays} 天未关闭：${i.title}`,
          desc: `发现于 ${i.foundAt} · ${p?.name ?? ''}`,
          projectId: i.projectId,
          projectName: p?.name,
          priority: i.priority,
          route: `/projects/${i.projectId}?tab=issue`,
        })
      }
    })

  /* ⑥ 任务逾期 */
  tasks
    .filter((t) => t.status !== 'done' && t.status !== 'canceled' && isOverdue(t.dueDate))
    .slice(0, 20)
    .forEach((t) => {
      const p = projects.find((x) => x.id === t.projectId)
      out.push({
        id: `al_task_${t.id}`,
        kind: 'progress',
        level: 'warn',
        title: `任务逾期：${t.name}`,
        desc: `计划完成 ${t.dueDate} · 当前 ${t.progress}%`,
        projectId: t.projectId,
        projectName: p?.name,
        priority: t.priority,
        route: `/projects/${t.projectId}?tab=task`,
      })
    })

  /* ⑦ 日报缺失（当日无工时记录的项目成员） */
  const todayStr = today.toISOString().slice(0, 10)
  const submitted = new Set(reports.filter((r) => r.date === todayStr).map((r) => r.employeeId))
  const buildingIds = new Set(projects.filter((p) => p.status === 'building').map((p) => p.id))
  emps
    .filter((e) => e.status === 'active' && !submitted.has(e.id) && e.projectIds.some((x) => buildingIds.has(x)))
    .slice(0, 10)
    .forEach((e) => {
      out.push({
        id: `al_rpt_${e.id}`,
        kind: 'progress',
        level: 'warn',
        title: `${e.name} 今日日报未提交`,
        desc: [e.department,e.position].filter(Boolean).join(' · ') || '请核对今日施工记录',
        priority: 'medium',
        route: '/reports',
      })
    })

  /* ⑧ 设备质保到期（P2-4）：30/60/90 天分级提醒 */
  const todayMs = today.getTime()
  for (const d of devices) {
    if (!d.warrantyUntil) continue
    const t = new Date(d.warrantyUntil).getTime()
    if (Number.isNaN(t) || t < todayMs) continue
    const days = Math.ceil((t - todayMs) / 86_400_000)
    if (days > CONFIG.warrantyWarnDays) continue
    const level = days <= CONFIG.warrantySevereDays ? 'severe' : days <= CONFIG.warrantyRiskDays ? 'risk' : 'warn'
    const p = d.projectId ? projects.find((x) => x.id === d.projectId) : null
    out.push({
      id: `al_war_${d.id}`,
      kind: 'device',
      level,
      title: `${d.name} 质保 ${days} 天后到期`,
      desc: `${d.brand} ${d.model}${p ? ` · ${p.name}` : ''} · 到期 ${d.warrantyUntil}`,
      projectId: d.projectId,
      projectName: p?.name,
      priority: level === 'severe' ? 'high' : 'medium',
      route: d.projectId ? `/projects/${d.projectId}?tab=devices` : '/devices',
    })
  }

  const order: Record<Priority, number> = { high: 0, medium: 1, low: 2 }
  return out.sort((a, b) => order[a.priority] - order[b.priority])
}

export const ALERT_CONFIG = CONFIG
