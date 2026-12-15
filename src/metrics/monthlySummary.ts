/**
 * 月报自动摘要（P3-3）
 *
 * 弱电项目月报是给甲方/公司管理层的正式材料，每次手写又重复。
 * 本模块按数据自动汇总：
 *   - 月内进度（百分比变化 + 任务数）
 *   - 月内成本（材料/人工/设备/其他 金额）
 *   - 月内人员（投入工时、Top 5 人员）
 *   - 月内设备/材料里程碑（首件到货、首次调试、首次验收）
 *   - 月内问题/风险（关闭/新增/逾期）
 *   - 月内变更/合同回款
 *
 * 风格：商务、简洁、可直接发老板
 * 输出：纯文本段落 + Markdown 摘要两种格式
 */

import { db } from '@/database'
import { money, n2 } from '@/utils'
import dayjs from 'dayjs'
import type { Task } from '@/models'
import { cmpText } from '@/utils/sort'

/**
 * 以「任务完成率」真实推导进度，替代原先 `newTasksDone * 3` 的拍脑袋系数。
 * from = 月初（排除本月已完成任务）的完成率；to = 当前完成率；delta = 二者之差。
 */
function taskProgress(tasks: Pick<Task, 'status'>[]): number {
  const live = tasks.filter((t) => t.status !== 'canceled')
  if (!live.length) return 0
  const done = live.filter((t) => t.status === 'done').length
  return Math.round((done / live.length) * 100)
}

export interface MonthlyReport {
  projectId: string
  projectName: string
  customer: string
  /** 月份：YYYY-MM */
  month: string
  /** 起始日期 */
  from: string
  /** 结束日期 */
  to: string
  /** 进度变化 */
  progress: { from: number; to: number; delta: number; newTasksDone: number }
  /** 成本结构 */
  cost: { total: number; material: number; labor: number; device: number; other: number; daily: { date: string; amount: number }[] }
  /** 人员工时 */
  labor: { totalHours: number; byEmployee: { name: string; hours: number; cost: number }[] }
  /** 设备里程碑 */
  devices: { firstArrived: number; firstInstalled: number; firstDebugged: number; firstAccepted: number; fault: number }
  /** 问题与风险 */
  issues: { opened: number; closed: number; overdue: number; highPriority: number }
  /** 合同回款 */
  contract: { newPayment: number; receivedAmount: number; outstanding: number }
  /** AI 自动写的总结 */
  summary: string
}

export async function buildMonthlyReport(projectId: string, month: string): Promise<MonthlyReport | null> {
  const project = await db.projects.get(projectId)
  if (!project) return null

  const from = dayjs(`${month}-01`).startOf('month').format('YYYY-MM-DD')
  const to = dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD')
  const [costs, reports, devices, issues, payments, tasks] = await Promise.all([
    db.costs.where('projectId').equals(projectId).toArray(),
    db.reports.where('projectId').equals(projectId).toArray(),
    db.devices.where('projectId').equals(projectId).toArray(),
    db.issues.where('projectId').equals(projectId).toArray(),
    db.payments.where('projectId').equals(projectId).toArray(),
    db.tasks.where('projectId').equals(projectId).toArray(),
  ])

  const inMonth = (s: string) => s >= from && s <= to
  const mCosts = costs.filter((c) => inMonth(c.date))
  const mReports = reports.filter((r) => inMonth(r.date))
  const mDevices = devices.filter((d) => inMonth(d.arrivedAt ?? '') || inMonth(d.installDate ?? '') || inMonth(d.debuggedAt ?? '') || inMonth(d.acceptedAt ?? ''))
  const mIssues = issues.filter((i) => inMonth(i.foundAt))
  const mPayments = payments.filter((p) => inMonth(p.planDate ?? ''))

  // 进度（真实：任务完成率差值，不再用 newTasksDone * 3 伪造）
  const doneThisMonth = tasks.filter((t) => t.status === 'done' && t.actualEndDate && inMonth(t.actualEndDate))
  const progressTo = taskProgress(tasks)
  const progressFrom = taskProgress(tasks.filter((t) => !doneThisMonth.includes(t)))
  const newTasksDone = doneThisMonth.length

  // 成本
  const total = mCosts.reduce((a, c) => a + c.amount, 0)
  const byCat = {
    material: mCosts.filter((c) => c.category === 'material').reduce((a, c) => a + c.amount, 0),
    labor: mCosts.filter((c) => c.category === 'labor').reduce((a, c) => a + c.amount, 0),
    device: mCosts.filter((c) => c.category === 'device').reduce((a, c) => a + c.amount, 0),
    other: mCosts.filter((c) => !['material', 'labor', 'device'].includes(c.category)).reduce((a, c) => a + c.amount, 0),
  }

  // 每日成本
  const dayMap = new Map<string, number>()
  for (const c of mCosts) dayMap.set(c.date, (dayMap.get(c.date) ?? 0) + c.amount)
  const daily = [...dayMap.entries()].map(([date, amount]) => ({ date, amount })).sort((a, b) => cmpText(a.date, b.date))

  // 工时
  const totalHours = mReports.reduce((a, r) => a + r.hours, 0)
  const empMap = new Map<string, { name: string; hours: number; cost: number }>()
  const employees = await db.employees.toArray()
  for (const r of mReports) {
    const emp = employees.find((e) => e.id === r.employeeId)
    const cur = empMap.get(r.employeeId) ?? { name: emp?.name ?? '未知', hours: 0, cost: 0 }
    cur.hours += r.hours
    cur.cost += r.hours * (emp?.hourRate ?? 0)
    empMap.set(r.employeeId, cur)
  }
  const byEmployee = [...empMap.values()].sort((a, b) => b.hours - a.hours).slice(0, 5)

  // 设备里程碑
  const firstArrived = mDevices.filter((d) => inMonth(d.arrivedAt ?? '')).length
  const firstInstalled = mDevices.filter((d) => inMonth(d.installDate ?? '')).length
  const firstDebugged = mDevices.filter((d) => inMonth(d.debuggedAt ?? '')).length
  const firstAccepted = mDevices.filter((d) => inMonth(d.acceptedAt ?? '')).length
  const fault = devices.filter((d) => d.status === 'fault').length

  // 问题
  const opened = mIssues.filter((i) => inMonth(i.foundAt)).length
  const closed = mIssues.filter((i) => i.status === 'closed' && inMonth(i.solvedAt ?? i.closedAt ?? '')).length
  const overdue = issues.filter((i) => i.status !== 'closed' && i.dueDate && i.dueDate < dayjs().format('YYYY-MM-DD')).length
  const highPriority = mIssues.filter((i) => i.priority === 'high').length

  // 回款
  const receivedAmount = payments.reduce((sum,p) => {
    if (!p.receipts?.length) return sum + (inMonth(p.receivedAt ?? '') ? (p.received ?? 0) : 0)
    return sum + p.receipts.reduce((s,r) => s + (inMonth(r.date) ? r.amount : 0),0)
  },0)
  const newPayment = mPayments.reduce((a, p) => a + p.amount, 0)
  const outstanding = payments.reduce((a, p) => a + Math.max(0, p.amount - (p.received ?? 0)), 0)

  // AI 总结
  const summary = composeSummary({
    projectName: project.name,
    month,
    progressPct: progressTo,
    total,
    byCat,
    totalHours,
    byEmployee,
    firstArrived,
    firstInstalled,
    firstDebugged,
    firstAccepted,
    fault,
    opened,
    closed,
    overdue,
    newTasksDone,
    receivedAmount,
    outstanding,
    newPayment,
  })

  return {
    projectId,
    projectName: project.name,
    customer: project.customer,
    month,
    from,
    to: to,
    progress: { from: progressFrom, to: progressTo, delta: progressTo - progressFrom, newTasksDone },
    cost: { total: n2(total), ...byCat, daily },
    labor: { totalHours: n2(totalHours), byEmployee },
    devices: { firstArrived, firstInstalled, firstDebugged, firstAccepted, fault },
    issues: { opened, closed, overdue, highPriority },
    contract: { newPayment: n2(newPayment), receivedAmount: n2(receivedAmount), outstanding: n2(outstanding) },
    summary,
  }
}

interface SummaryInputs {
  projectName: string
  month: string
  progressPct: number
  total: number
  byCat: { material: number; labor: number; device: number; other: number }
  totalHours: number
  byEmployee: { name: string; hours: number; cost: number }[]
  firstArrived: number
  firstInstalled: number
  firstDebugged: number
  firstAccepted: number
  fault: number
  opened: number
  closed: number
  overdue: number
  newTasksDone: number
  receivedAmount: number
  outstanding: number
  newPayment: number
}

function composeSummary(s: SummaryInputs): string {
  const lines: string[] = []
  lines.push(`【${s.projectName} · ${s.month} 月度小结】`)
  lines.push('')
  lines.push(`1. 整体进度：当前完成度 ${s.progressPct.toFixed(1)}%，本月新完成 ${s.newTasksDone} 项任务。`)
  if (s.totalHours > 0) {
    lines.push(`2. 本月累计投入 ${s.totalHours.toFixed(1)} 工时，主要由 ${s.byEmployee.slice(0, 3).map((e) => `${e.name}（${e.hours.toFixed(0)}h）`).join('、')} 完成。`)
  }
  if (s.total > 0) {
    const parts: string[] = []
    if (s.byCat.material) parts.push(`材料 ${money(s.byCat.material, true)}`)
    if (s.byCat.labor) parts.push(`人工 ${money(s.byCat.labor, true)}`)
    if (s.byCat.device) parts.push(`设备 ${money(s.byCat.device, true)}`)
    if (s.byCat.other) parts.push(`其他 ${money(s.byCat.other, true)}`)
    lines.push(`3. 本月新增成本 ${money(s.total, true)}（${parts.join(' / ')}）。`)
  }
  if (s.firstArrived || s.firstInstalled || s.firstDebugged || s.firstAccepted) {
    lines.push(`4. 设备里程碑：本月到货 ${s.firstArrived} 台，安装 ${s.firstInstalled} 台，调试 ${s.firstDebugged} 台，验收 ${s.firstAccepted} 台。`)
  }
  if (s.opened || s.closed) {
    lines.push(`5. 问题与风险：新增 ${s.opened} 项，关闭 ${s.closed} 项。${s.overdue > 0 ? `仍有 ${s.overdue} 项逾期未关闭，需重点跟进。` : '无逾期问题。'}`)
  }
  if (s.fault > 0) {
    lines.push(`6. 当前故障设备 ${s.fault} 台，建议安排排查。`)
  }
  if (s.receivedAmount > 0 || s.outstanding > 0) {
    lines.push(`7. 合同回款：本月实收 ${money(s.receivedAmount, true)}；累计未回款 ${money(s.outstanding, true)}。`)
  }
  if (s.progressPct >= 95) {
    lines.push('')
    lines.push('项目接近收尾，建议尽快组织竣工验收与资料归档。')
  } else if (s.progressPct < 30) {
    lines.push('')
    lines.push('项目处于前期阶段，请关注勘察、设计、采购的关键节点。')
  }
  return lines.join('\n')
}

/** 导出 markdown（用于粘贴到飞书/钉钉/邮件） */
export function toMarkdown(r: MonthlyReport): string {
  const m = r.cost
  return [
    `# ${r.projectName} · ${r.month} 月报`,
    ``,
    `> 客户：${r.customer}　|　区间：${r.from} ~ ${r.to}`,
    ``,
    `## 自动摘要`,
    r.summary.split('\n').map((l) => (l ? `> ${l}` : `>`)).join('\n'),
    ``,
    `## 关键数字`,
    `| 指标 | 数值 |`,
    `| --- | --- |`,
    `| 项目进度 | ${r.progress.to.toFixed(1)}% |`,
    `| 本月任务完成 | ${r.progress.newTasksDone} |`,
    `| 累计工时 | ${r.labor.totalHours.toFixed(1)} h |`,
    `| 本月成本 | ¥${m.total.toLocaleString()} |`,
    `| - 材料 | ¥${m.material.toLocaleString()} |`,
    `| - 人工 | ¥${m.labor.toLocaleString()} |`,
    `| - 设备 | ¥${m.device.toLocaleString()} |`,
    `| - 其他 | ¥${m.other.toLocaleString()} |`,
    `| 设备里程碑 | 到货 ${r.devices.firstArrived} / 安装 ${r.devices.firstInstalled} / 调试 ${r.devices.firstDebugged} / 验收 ${r.devices.firstAccepted} |`,
    `| 故障设备 | ${r.devices.fault} |`,
    `| 问题 | 新增 ${r.issues.opened} / 关闭 ${r.issues.closed} / 逾期 ${r.issues.overdue} |`,
    `| 回款 | 实收 ¥${r.contract.receivedAmount.toLocaleString()} / 未收 ¥${r.contract.outstanding.toLocaleString()} |`,
    ``,
    `## 投入工时 Top 5`,
    r.labor.byEmployee.length
      ? `| 人员 | 工时 | 人工成本 |\n| --- | --- | --- |\n${r.labor.byEmployee.map((e) => `| ${e.name} | ${e.hours.toFixed(1)}h | ¥${e.cost.toFixed(0)} |`).join('\n')}`
      : '_本月无工时记录_',
    ``,
    `> 报表生成于 ${dayjs().format('YYYY-MM-DD HH:mm')} · 由弱电项目工作台自动生成`,
  ].join('\n')
}
