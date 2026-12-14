/**
 * 项目成本 S 曲线 / 挣值管理（P3-1）
 *
 * 弱电项目看 CPI/SPI 健康度的硬指标，比"利润率"更早发现风险。
 *
 * 核心公式：
 *   PV  = Σ 计划时间内应完成工作的预算价值
 *   EV  = Σ 实际完成工作的预算价值（按完成率 × 预算）
 *   AC  = Σ 实际已发生成本
 *   CPI = EV / AC   （>1 节省；<1 超支）
 *   SPI = EV / PV   （>1 提前；<1 滞后）
 *   EAC = BAC / CPI（完工估算 = 总预算 / 成本绩效）
 *   VAC = BAC - EAC（偏差）
 *
 * 假设：
 *   - BAC ≈ contractAmount（合同金额作为完工预算）
 *   - 各阶段按 phases[].weight 等分 BAC
 *   - AC 来自真实 costs 表（材料 + 人工 + 设备 + 其他）
 *   - 进度来自 project.progress / autoProgress
 */

import { db } from '@/database'
import { n2 } from '@/utils'
import dayjs from 'dayjs'
import { cmpText } from '@/utils/sort'

export interface EvmPoint {
  date: string // YYYY-MM-DD
  /** 计划值（按阶段均分） */
  pv: number
  /** 挣值（按阶段完成度） */
  ev: number
  /** 实际成本（已发生的成本累计） */
  ac: number
  /** 当日成本绩效 */
  cpi: number
  /** 当日进度绩效 */
  spi: number
}

export interface EvmSnapshot {
  bac: number // Budget At Completion
  pv: number
  ev: number
  ac: number
  cpi: number
  spi: number
  eac: number
  vac: number
  /** 健康度判定 */
  status: 'healthy' | 'watch' | 'risk' | 'critical'
  statusText: string
  /** 时间序列（按周） */
  series: EvmPoint[]
  /** 已发生成本按类别拆分 */
  byCategory: { category: string; amount: number }[]
  /** 四类成本覆盖（人工/材料/设备/分包），覆盖不足时 CPI 不可信 */
  coverage: { key: string; label: string; amount: number }[]
  covered: number
  /** 覆盖 ≥3 类才算可信；否则 CPI/EAC 只做参考，不给精确小数 */
  complete: boolean
}

/** 类别标签 */
const CAT_LABEL: Record<string, string> = {
  material: '材料',
  labor: '人工',
  device: '设备',
  tool: '工具',
  travel: '交通',
  lodging: '住宿',
  transport: '运输',
  other: '其他',
}

/** 单项目 EVM 计算 */
export async function computeEvm(projectId: string, today = new Date()): Promise<EvmSnapshot> {
  const [project, costs] = await Promise.all([db.projects.get(projectId), db.costs.where('projectId').equals(projectId).toArray()])
  if (!project) {
    return emptyEvm()
  }
  const bac = Math.max(project.contractAmount || 0, project.budgetCost || 0)
  // 阶段均分
  const phases = project.phases?.length ? project.phases : [{ name: '实施', start: project.startDate, end: project.endDate, progress: project.progress ?? 0, status: 'doing' as const, id: 'phs_default', order: 0 }]
  const projectStart = dayjs(project.startDate).startOf('day')
  const projectEnd = dayjs(project.endDate).endOf('day')
  const daysTotal = Math.max(1, projectEnd.diff(projectStart, 'day') + 1)
  const progress = (project.progress ?? project.autoProgress ?? 0) / 100

  // 各时间点 PV/EV/AC
  // 周颗粒度（弱电项目通常 1~3 个月，按周合理）
  const weeks: EvmPoint[] = []
  const totalCost = costs.reduce((a, c) => a + c.amount, 0)
  const byCategoryMap = new Map<string, number>()
  for (const c of costs) byCategoryMap.set(c.category, (byCategoryMap.get(c.category) ?? 0) + c.amount)
  const byCategory = [...byCategoryMap.entries()].map(([category, amount]) => ({ category: CAT_LABEL[category] ?? category, amount: n2(amount) })).sort((a, b) => b.amount - a.amount)

  // 成本完整度：哪一类为 0，CPI/EAC 就不可信（弱电项目设备与分包通常占大头）
  const sumCat = (cats: string[]) => costs.filter((c) => cats.includes(c.category)).reduce((a, c) => a + c.amount, 0)
  const coverage = [
    { key: 'labor', label: '人工', amount: n2(sumCat(['labor'])) },
    { key: 'material', label: '材料', amount: n2(sumCat(['material', 'tool'])) },
    { key: 'device', label: '设备', amount: n2(sumCat(['device'])) },
    { key: 'subcontract', label: '分包', amount: n2(sumCat(['subcontract'])) },
  ]
  const covered = coverage.filter((c) => c.amount > 0).length
  const complete = covered >= 3

  // 假定 AC 按 cost.date 累计（若不均匀，则线性插值）
  const sorted = [...costs].sort((a, b) => cmpText(a.date, b.date))
  const costByDate = new Map<string, number>()
  for (const c of sorted) costByDate.set(c.date, (costByDate.get(c.date) ?? 0) + c.amount)

  // 构造一个时间线：项目开始 -> 每周 -> 今天（或项目结束）
  const endTs = today.getTime() < projectEnd.valueOf() ? today : projectEnd.toDate()
  let acRunning = 0
  const sortedDateKeys = [...costByDate.keys()].sort()
  let costIdx = 0
  for (let d = projectStart.valueOf(); d <= endTs.valueOf(); d += 7 * 86_400_000) {
    const dateStr = dayjs(d).format('YYYY-MM-DD')
    // AC 累加
    while (costIdx < sortedDateKeys.length && sortedDateKeys[costIdx]! <= dateStr) {
      acRunning += costByDate.get(sortedDateKeys[costIdx]!) ?? 0
      costIdx++
    }
    const elapsedDays = (d - projectStart.valueOf()) / 86_400_000
    // PV = BAC × 已计划完成的阶段比例
    let pv = 0
    for (const p of phases) {
      const pStart = dayjs(p.start).valueOf()
      const pEnd = dayjs(p.end).valueOf()
      const pDays = (pEnd - pStart) / 86_400_000 + 1
      const plannedFrac = Math.max(0, Math.min(1, (d - pStart) / 86_400_000 / pDays))
      pv += bac * (pDays / daysTotal) * plannedFrac
    }
    // EV = BAC × 整体进度（按实际完成度）
    const elapsedFrac = elapsedDays / daysTotal
    // 用 SPI 反推 EV：项目当前应交付的价值 = 计划 × SPI 真实表现 → 这里我们用 progress
    const ev = bac * Math.min(progress, elapsedFrac > 0.99 ? progress : elapsedFrac * 1.05)
    const cpi = acRunning > 0 ? ev / acRunning : 1
    const spi = pv > 0 ? ev / pv : 1
    weeks.push({
      date: dateStr,
      pv: n2(pv),
      ev: n2(ev),
      ac: n2(acRunning),
      cpi: n2(cpi),
      spi: n2(spi),
    })
  }
  // 末尾追加当前真实值
  const last = weeks[weeks.length - 1]
  if (last) {
    last.ac = n2(totalCost)
    last.cpi = totalCost > 0 ? n2((bac * progress) / totalCost) : 1
  }

  const finalPV = weeks[weeks.length - 1]?.pv ?? 0
  const finalEV = n2(bac * progress)
  const finalAC = n2(totalCost)
  const cpi = finalAC > 0 ? n2(finalEV / finalAC) : 1
  const spi = finalPV > 0 ? n2(finalEV / finalPV) : 1
  const eac = cpi > 0 ? n2(bac / cpi) : bac
  const vac = n2(bac - eac)

  let status: EvmSnapshot['status'] = 'healthy'
  let statusText = '健康'
  if (cpi < 0.85 || spi < 0.85) {
    status = 'critical'
    statusText = '严重风险'
  } else if (cpi < 0.95 || spi < 0.95) {
    status = 'risk'
    statusText = '需要关注'
  } else if (cpi < 1 || spi < 1) {
    status = 'watch'
    statusText = '轻微偏差'
  }

  return {
    bac: n2(bac),
    pv: finalPV,
    ev: finalEV,
    ac: finalAC,
    cpi,
    spi,
    eac,
    vac,
    status: complete ? status : 'watch',
    statusText: complete ? statusText : '成本未录全',
    series: weeks,
    byCategory,
    coverage,
    covered,
    complete,
  }
}

function emptyEvm(): EvmSnapshot {
  return {
    bac: 0, pv: 0, ev: 0, ac: 0, cpi: 1, spi: 1, eac: 0, vac: 0,
    status: 'healthy', statusText: '无数据', series: [], byCategory: [],
    coverage: [], covered: 0, complete: false,
  }
}

/** 公司级（多项目）EVM 汇总 */
export async function computeCompanyEvm(): Promise<{ totalBAC: number; totalEV: number; totalAC: number; cpi: number; spi: number }> {
  const [projects, costs] = await Promise.all([db.projects.toArray(), db.costs.toArray()])
  let totalBAC = 0
  let totalEV = 0
  let totalAC = 0
  let totalPV = 0
  for (const p of projects) {
    if (p.status === 'archived') continue
    const bac = p.contractAmount || 0
    const progress = (p.progress ?? p.autoProgress ?? 0) / 100
    totalBAC += bac
    totalEV += bac * progress
    totalPV += bac * Math.min(1, dayjs().diff(dayjs(p.startDate), 'day', true) / Math.max(1, dayjs(p.endDate).diff(dayjs(p.startDate), 'day', true)))
    totalAC += costs.filter((c) => c.projectId === p.id).reduce((a, c) => a + c.amount, 0)
  }
  return {
    totalBAC: n2(totalBAC),
    totalEV: n2(totalEV),
    totalAC: n2(totalAC),
    cpi: totalAC > 0 ? n2(totalEV / totalAC) : 1,
    spi: totalPV > 0 ? n2(totalEV / totalPV) : 1,
  }
}
