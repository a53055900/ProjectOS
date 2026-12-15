import dayjs from 'dayjs'
import * as XLSX from 'xlsx'
import { getExportOrgName } from '@/utils/exporters'
import { db } from '@/database'
import { projectMetrics } from './project'
import { money, n2, TODAY } from '@/utils'
import type { BomItem, CostCategory, Device, Issue, Project, Task } from '@/models'
import { cmpText } from '@/utils/sort'

/**
 * 项目月报 / 项目数字档案（P1-19 / P1-20）
 * 数据全部由业务记录自动汇总，项目经理只点一下，不用再整理数据。
 */

export interface MonthlyReport {
  project: Project
  month: string
  generatedAt: string
  progress: { auto: number; manual: number | null; planned: number; deviation: number }
  amount: { contract: number; budget: number; actualCost: number; forecastCost: number; profit: number; margin: number }
  monthWork: { reports: number; hours: number; laborCost: number; workers: { name: string; hours: number; cost: number }[] }
  devices: { installedThisMonth: number; debuggedThisMonth: number; total: number; installed: number; debugged: number; accepted: number; fault: number }
  bom: { name: string; unit: string; planQty: number; doneQty: number; rate: number }[]
  materials: { name: string; unit: string; qty: number; amount: number }[]
  issues: { total: number; open: number; closed: number; overdue: number }
  risks: { total: number; open: number; high: number }
  costs: { category: CostCategory; amount: number }[]
  tasks: { done: number; total: number; overdue: number; list: { name: string; owner: string; status: string; progress: number; due: string }[] }
  nextPlan: string[]
}

export async function buildMonthlyReport(projectId: string, month = TODAY().slice(0, 7)): Promise<MonthlyReport | null> {
  const project = await db.projects.get(projectId)
  if (!project) return null
  const m = await projectMetrics(projectId)
  const [reports, devices, bom, issues, risks, tasks, txs, materials, workQty, emps] = await Promise.all([
    db.reports.where('projectId').equals(projectId).toArray(),
    db.devices.where('projectId').equals(projectId).toArray(),
    db.bomItems.where('projectId').equals(projectId).toArray(),
    db.issues.where('projectId').equals(projectId).toArray(),
    db.risks.where('projectId').equals(projectId).toArray(),
    db.tasks.where('projectId').equals(projectId).toArray(),
    db.stockTx.toArray(),
    db.materials.toArray(),
    db.workQty.where('projectId').equals(projectId).toArray(),
    db.employees.toArray(),
  ])
  const emp = new Map(emps.map((e) => [e.id, e]))
  const inMonth = (d?: string) => !!d && d.slice(0, 7) === month
  const monthReports = reports.filter((r) => inMonth(r.date))

  const workers = new Map<string, { name: string; hours: number; cost: number }>()
  for (const r of monthReports) {
    const e = emp.get(r.employeeId)
    const rate = e?.hourRate ?? project.hourRate ?? 0
    const cur = workers.get(r.employeeId) ?? { name: e?.name ?? '未知', hours: 0, cost: 0 }
    cur.hours += r.hours || 0
    cur.cost += (r.hours || 0) * rate
    workers.set(r.employeeId, cur)
  }

  const monthQtyByBom = new Map<string, number>()
  for (const w of workQty.filter((w) => inMonth(w.date))) {
    if (!w.bomItemId) continue
    monthQtyByBom.set(w.bomItemId, (monthQtyByBom.get(w.bomItemId) ?? 0) + w.quantity)
  }

  const monthTx = txs.filter((t) => t.projectId === projectId && inMonth(t.date))
  const matGroups = new Map<string, { name: string; unit: string; qty: number; amount: number }>()
  for (const t of monthTx.filter((t) => t.type === 'out')) {
    const mat = materials.find((x) => x.id === t.materialId)
    const cur = matGroups.get(t.materialId) ?? { name: mat?.name ?? t.materialId, unit: mat?.unit ?? '', qty: 0, amount: 0 }
    cur.qty += t.quantity
    cur.amount += t.quantity * t.unitPrice
    matGroups.set(t.materialId, cur)
  }

  const openIssues = issues.filter((i) => i.status !== 'closed')
  const liveTasks = tasks.filter((t) => t.status !== 'canceled')

  return {
    project,
    month,
    generatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    progress: {
      auto: m?.autoProgress ?? 0,
      manual: project.progressMode === 'manual' ? (project.manualProgress ?? null) : null,
      planned: m?.plannedProgress ?? 0,
      deviation: m?.progressDeviation ?? 0,
    },
    amount: {
      contract: m?.contractAmount ?? 0,
      budget: m?.budgetCost ?? 0,
      actualCost: m?.actualCost ?? 0,
      forecastCost: m?.forecastCost ?? 0,
      profit: m?.actualProfit ?? 0,
      margin: m?.margin ?? 0,
    },
    monthWork: {
      reports: monthReports.length,
      hours: n2(monthReports.reduce((a, r) => a + (r.hours || 0), 0)),
      laborCost: n2([...workers.values()].reduce((a, w) => a + w.cost, 0)),
      workers: [...workers.values()].sort((a, b) => b.hours - a.hours),
    },
    devices: {
      installedThisMonth: devices.filter((d) => inMonth(d.installDate)).length,
      debuggedThisMonth: devices.filter((d) => inMonth(d.debuggedAt)).length,
      total: devices.length,
      installed: devices.filter((d) => ['installed', 'debugging', 'accepted'].includes(d.status)).length,
      debugged: devices.filter((d) => ['debugging', 'accepted'].includes(d.status)).length,
      accepted: devices.filter((d) => d.status === 'accepted').length,
      fault: devices.filter((d) => d.status === 'fault').length,
    },
    bom: bom
      .map((b: BomItem) => ({
        name: b.name,
        unit: b.unit,
        planQty: b.planQty,
        doneQty: n2(monthQtyByBom.get(b.id) ?? 0),
        rate: b.planQty ? n2(((monthQtyByBom.get(b.id) ?? 0) / b.planQty) * 100) : 0,
      }))
      .filter((b) => b.doneQty > 0),
    materials: [...matGroups.values()].sort((a, b) => b.amount - a.amount),
    issues: {
      total: issues.length,
      open: openIssues.length,
      closed: issues.length - openIssues.length,
      overdue: openIssues.filter((i) => i.dueDate && dayjs(i.dueDate).isBefore(dayjs(), 'day')).length,
    },
    risks: {
      total: risks.length,
      open: risks.filter((r) => r.status !== 'closed').length,
      high: risks.filter((r) => r.status !== 'closed' && (r.level === 'high' || r.level === 'severe')).length,
    },
    costs: Object.entries(m?.costByCategory ?? {})
      .filter(([, v]) => (v as number) > 0)
      .map(([k, v]) => ({ category: k as CostCategory, amount: n2(v as number) }))
      .sort((a, b) => b.amount - a.amount),
    tasks: {
      total: liveTasks.length,
      done: liveTasks.filter((t) => t.status === 'done').length,
      overdue: liveTasks.filter((t) => t.status !== 'done' && t.dueDate && dayjs(t.dueDate).isBefore(dayjs(), 'day')).length,
      list: liveTasks
        .filter((t: Task) => t.status !== 'done')
        .slice(0, 12)
        .map((t: Task) => ({ name: t.name, owner: emp.get(t.ownerId)?.name ?? '—', status: t.status, progress: t.progress, due: t.dueDate })),
    },
    nextPlan: buildNextPlan(liveTasks, openIssues, devices),
  }
}

/** 下月计划：从「未完成任务 + 未关闭问题 + 未调试设备」自动推导，不用人写 */
function buildNextPlan(tasks: Task[], issues: Issue[], devices: Device[]): string[] {
  const out: string[] = []
  const soon = tasks
    .filter((t) => t.status !== 'done' && t.status !== 'canceled')
    .sort((a, b) => cmpText(a.dueDate, b.dueDate))
    .slice(0, 5)
  for (const t of soon) out.push(`推进任务「${t.name}」（计划 ${t.dueDate} 前完成，当前 ${t.progress ?? 0}%）`)
  const notDebug = devices.filter((d) => !['debugging', 'accepted'].includes(d.status)).length
  if (notDebug) out.push(`完成剩余 ${notDebug} 台设备的安装与调试`)
  const overdue = issues.filter((i) => i.dueDate && dayjs(i.dueDate).isBefore(dayjs(), 'day')).length
  if (overdue) out.push(`闭环 ${overdue} 项逾期问题`)
  if (!out.length) out.push('按计划推进收尾与竣工资料整理')
  return out
}

/* ---------------- 导出 ---------------- */

function download(wb: XLSX.WorkBook, filename: string) {
  XLSX.writeFile(wb, filename)
}

/** 一键导出月报 Excel */
export async function exportMonthlyReport(projectId: string, month?: string): Promise<string> {
  const r = await buildMonthlyReport(projectId, month)
  if (!r) throw new Error('项目不存在')
  const wb = XLSX.utils.book_new()

  const company = getExportOrgName()
  const head = [
    ...(company ? [[company], []] : []),
    ['项目名称', r.project.name],
    ['项目编号', r.project.code],
    ['报告月份', r.month],
    ['生成时间', r.generatedAt],
    [],
    ['一、项目进度'],
    ['自动计算进度', `${r.progress.auto}%`],
    ['计划进度', `${r.progress.planned}%`],
    ['进度偏差', `${r.progress.deviation}%`],
    ['人工锁定值', r.progress.manual === null ? '未锁定' : `${r.progress.manual}%`],
    [],
    ['二、成本与利润'],
    ['合同金额', money(r.amount.contract)],
    ['预算成本', money(r.amount.budget)],
    ['实际成本', money(r.amount.actualCost)],
    ['预计最终成本', money(r.amount.forecastCost)],
    ['实际利润', money(r.amount.profit)],
    ['毛利率', `${r.amount.margin}%`],
    [],
    ['三、本月投入'],
    ['日报条数', r.monthWork.reports],
    ['本月工时', r.monthWork.hours],
    ['本月人工成本', money(r.monthWork.laborCost)],
    [],
    ['四、设备'],
    ['设备总数', r.devices.total],
    ['已安装', r.devices.installed],
    ['已调试', r.devices.debugged],
    ['已验收', r.devices.accepted],
    ['故障', r.devices.fault],
    ['本月安装', r.devices.installedThisMonth],
    ['本月调试', r.devices.debuggedThisMonth],
    [],
    ['五、问题与风险'],
    ['问题总数', r.issues.total],
    ['未关闭', r.issues.open],
    ['已关闭', r.issues.closed],
    ['逾期', r.issues.overdue],
    ['风险未关闭', r.risks.open],
    ['高风险', r.risks.high],
    [],
    ['六、下月计划'],
    ...r.nextPlan.map((p, i) => [`${i + 1}`, p]),
  ]
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(head), '月报总览')

  if (r.monthWork.workers.length) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(r.monthWork.workers.map((w) => ({ 姓名: w.name, 工时: w.hours, 人工成本: n2(w.cost) }))),
      '人员投入',
    )
  }
  if (r.bom.length) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(r.bom.map((b) => ({ 名称: b.name, 单位: b.unit, 计划量: b.planQty, 本月完成: b.doneQty, 完成率: `${b.rate}%` }))),
      '本月施工量',
    )
  }
  if (r.materials.length) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(r.materials.map((m) => ({ 名称: m.name, 数量: `${m.qty}${m.unit}`, 金额: n2(m.amount) }))),
      '本月材料',
    )
  }
  if (r.costs.length) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(r.costs.map((c) => ({ 成本分类: c.category, 金额: c.amount }))),
      '成本构成',
    )
  }
  if (r.tasks.list.length) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(r.tasks.list.map((t) => ({ 任务: t.name, 负责人: t.owner, 状态: t.status, 完成率: `${t.progress}%`, 截止: t.due }))),
      '未完成任务',
    )
  }

  const filename = `${r.project.name}-${r.month}月报.xlsx`
  download(wb, filename)
  return filename
}

/* ---------------- 项目数字档案（P1-20） ---------------- */

/** 19 类竣工资料目录（弱电项目交付标准） */
export const ARCHIVE_SECTIONS = [
  '01 项目合同',
  '02 项目立项',
  '03 现场勘察',
  '04 设计方案',
  '05 施工方案',
  '06 网络拓扑',
  '07 系统拓扑',
  '08 设备清单',
  '09 IP 地址表',
  '10 施工日志',
  '11 现场照片',
  '12 采购资料',
  '13 变更记录',
  '14 问题整改',
  '15 调试记录',
  '16 培训记录',
  '17 验收资料',
  '18 竣工资料',
  '19 售后维保',
] as const

export interface ArchiveItem {
  section: string
  count: number
  source: string
  missing: boolean
}

export async function buildProjectArchive(projectId: string): Promise<{ items: ArchiveItem[]; ready: number; total: number }> {
  const [docs, photos, reports, devices, bom, orders, changes, issues, workRecords, acceptances, tickets, contracts] =
    await Promise.all([
      db.docs.where('projectId').equals(projectId).toArray(),
      db.photos.where('projectId').equals(projectId).toArray(),
      db.reports.where('projectId').equals(projectId).toArray(),
      db.devices.where('projectId').equals(projectId).toArray(),
      db.bomItems.where('projectId').equals(projectId).toArray(),
      db.orders.where('projectId').equals(projectId).toArray(),
      db.changes.where('projectId').equals(projectId).toArray(),
      db.issues.where('projectId').equals(projectId).toArray(),
      db.workRecords.where('projectId').equals(projectId).toArray(),
      db.acceptances.where('projectId').equals(projectId).toArray(),
      db.tickets.where('projectId').equals(projectId).toArray(),
      db.contracts.where('projectId').equals(projectId).toArray(),
    ])

  const byCat = (cats: string[]) => docs.filter((d) => cats.includes(d.category)).length
  const map: Record<string, { count: number; source: string }> = {
    '01 项目合同': { count: contracts.length, source: '合同管理' },
    '02 项目立项': { count: byCat(['contract', 'other']), source: '项目资料' },
    '03 现场勘察': { count: byCat(['survey']), source: '项目资料' },
    '04 设计方案': { count: byCat(['design']), source: '项目资料' },
    '05 施工方案': { count: byCat(['construction']), source: '项目资料' },
    '06 网络拓扑': { count: byCat(['topology', 'network']), source: '项目资料' },
    '07 系统拓扑': { count: byCat(['topology', 'system']), source: '项目资料' },
    '08 设备清单': { count: devices.length + bom.length, source: '设备台账 / BOM' },
    '09 IP 地址表': { count: devices.filter((d) => d.ip).length, source: '设备台账（IP 字段）' },
    '10 施工日志': { count: reports.length, source: '员工日报' },
    '11 现场照片': { count: photos.length, source: '项目照片' },
    '12 采购资料': { count: orders.length, source: '采购单' },
    '13 变更记录': { count: changes.length, source: '项目变更' },
    '14 问题整改': { count: issues.length, source: '问题中心' },
    '15 调试记录': { count: workRecords.filter((r) => r.type === 'debug').length + devices.filter((d) => d.debuggedAt).length, source: '施工记录 / 设备' },
    '16 培训记录': { count: workRecords.filter((r) => r.type === 'training').length, source: '施工记录' },
    '17 验收资料': { count: acceptances.length, source: '验收管理' },
    '18 竣工资料': { count: byCat(['completion', 'acceptance']), source: '项目资料' },
    '19 售后维保': { count: tickets.length, source: '售后工单' },
  }

  const items: ArchiveItem[] = ARCHIVE_SECTIONS.map((s) => ({
    section: s,
    count: map[s]?.count ?? 0,
    source: map[s]?.source ?? '—',
    missing: (map[s]?.count ?? 0) === 0,
  }))
  return { items, ready: items.filter((i) => !i.missing).length, total: items.length }
}

export async function exportProjectArchive(projectId: string): Promise<string> {
  const { items } = await buildProjectArchive(projectId)
  const project = await db.projects.get(projectId)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ...(getExportOrgName() ? [[getExportOrgName()], []] : []),
      ['项目名称', project?.name ?? ''],
      ['项目编号', project?.code ?? ''],
      ['导出日期', TODAY()],
      [],
      ['目录', '资料数', '数据来源', '状态'],
      ...items.map((i) => [i.section, i.count, i.source, i.missing ? '缺项' : '齐备']),
    ]),
    '档案清单',
  )
  const filename = `${project?.name ?? '项目'}-数字档案-${TODAY()}.xlsx`
  download(wb, filename)
  return filename
}
