/**
 * 成本异常预警
 *
 * 项目成本最容易出的问题不是"算错"，而是"根本没记"——只录了材料没录人工，毛利率就会虚高到
 * 70% 以上，看着像赚翻了，其实是在自欺。这套规则把"看着不对"的数字找出来，给一句能照做的建议。
 *
 * 全部在本地算（数据本来就在 IndexedDB / 服务端已同步），不依赖外部 AI 服务。
 */
import { db } from '@/database'
import type { Project, ProjectCost } from '@/models'

export type AlertLevel = 'risk' | 'warn' | 'info'

export interface CostAlert {
  id: string
  level: AlertLevel
  /** 一句话结论，列表里直接显示 */
  title: string
  /** 数据依据 */
  detail: string
  /** 建议动作 */
  action?: string
  projectId?: string
  projectName?: string
  /** 用于排序：影响金额越大越靠前 */
  impact: number
}

const LEVEL_WEIGHT: Record<AlertLevel, number> = { risk: 0, warn: 1, info: 2 }

const money = (n: number) => `¥${Math.round(n).toLocaleString('zh-CN')}`
const pct = (n: number) => `${n.toFixed(1)}%`

/** 施工中、需要盯成本的状态；立项/归档的项目不打扰 */
const ACTIVE_STATUS: Project['status'][] = ['building', 'accepting', 'paused']

/** 弱电项目成本的四类主干科目 */
const CORE_CATEGORIES: { key: ProjectCost['category']; label: string }[] = [
  { key: 'material', label: '材料' },
  { key: 'labor', label: '人工' },
  { key: 'subcontract', label: '分包' },
  { key: 'device', label: '设备' },
]

export interface BuildAlertOptions {
  /** 只看某个项目（项目详情页用） */
  projectId?: string
  /** 当前日期，便于测试注入 */
  today?: string
}

export async function buildCostAlerts(opts: BuildAlertOptions = {}): Promise<CostAlert[]> {
  const today = opts.today ?? new Date().toISOString().slice(0, 10)
  const [projects, costs, payments] = await Promise.all([
    db.projects.toArray(),
    db.costs.toArray(),
    db.payments.toArray(),
  ])

  const scoped = opts.projectId ? projects.filter((p) => p.id === opts.projectId) : projects
  const alerts: CostAlert[] = []

  for (const project of scoped) {
    const list = costs.filter((c) => c.projectId === project.id)
    const total = list.reduce((a, c) => a + (c.amount || 0), 0)
    const contract = project.contractAmount || 0
    const active = ACTIVE_STATUS.includes(project.status)
    const pid = project.id
    const pname = project.name

    // ---- 1. 毛利率虚高：大概率成本没录全 ----
    if (contract > 0 && active) {
      const rate = ((contract - total) / contract) * 100
      if (rate >= 40) {
        alerts.push({
          id: `margin-high-${pid}`,
          level: 'risk',
          title: `${pname} 毛利率 ${pct(rate)}，成本很可能没录全`,
          detail: `合同 ${money(contract)}，已录成本 ${money(total)}。弱电工程正常毛利在 15%–30%，超过 40% 基本都是漏记。`,
          action: (() => {
            // 已经记了的科目别再劝人「补齐」，只说真正缺的，否则提示永远不变等于没提示
            const missing = CORE_CATEGORIES.filter((c) => !list.some((x) => x.category === c.key)).map((c) => c.label)
            return missing.length ? `补齐${missing.join('、')}票据后再看利润` : '四类成本都已入账，核对单价与工程量是否属实'
          })(),
          projectId: pid,
          projectName: pname,
          impact: Math.abs(contract - total),
        })
      } else if (rate < 0) {
        alerts.push({
          id: `margin-neg-${pid}`,
          level: 'risk',
          title: `${pname} 已经亏损 ${money(Math.abs(contract - total))}`,
          detail: `合同 ${money(contract)}，成本 ${money(total)}，超支 ${pct((Math.abs(rate)))}。`,
          action: '核对是否有重复入账，同时准备变更签证',
          projectId: pid,
          projectName: pname,
          impact: Math.abs(contract - total),
        })
      } else if (rate < 5) {
        alerts.push({
          id: `margin-thin-${pid}`,
          level: 'warn',
          title: `${pname} 毛利率只剩 ${pct(rate)}`,
          detail: `合同 ${money(contract)}，成本 ${money(total)}。利润空间已经很薄，再出一次返工就会亏。`,
          action: '盯住剩余工程量，避免无偿增项',
          projectId: pid,
          projectName: pname,
          impact: total,
        })
      }
    }

    // ---- 2. 预算超支 ----
    const budget = project.budgetCost || 0
    if (budget > 0) {
      const used = total / budget
      if (used > 1) {
        alerts.push({
          id: `budget-over-${pid}`,
          level: 'risk',
          title: `${pname} 成本已超预算 ${money(total - budget)}`,
          detail: `预算 ${money(budget)}，实际 ${money(total)}，用了 ${pct(used * 100)}。`,
          action: '查超支科目，能转签证的尽快办',
          projectId: pid,
          projectName: pname,
          impact: total - budget,
        })
      } else if (used >= 0.9) {
        alerts.push({
          id: `budget-near-${pid}`,
          level: 'warn',
          title: `${pname} 预算已用 ${pct(used * 100)}`,
          detail: `预算 ${money(budget)}，已发生 ${money(total)}，剩余 ${money(budget - total)}。`,
          action: '剩余工序按量核算，别再垫钱',
          projectId: pid,
          projectName: pname,
          impact: total,
        })
      }
    }

    // ---- 3. 主干科目缺失：一类都没录，利润一定是假的 ----
    if (active && total > 0) {
      const missing = CORE_CATEGORIES.filter((c) => !list.some((x) => x.category === c.key && (x.amount || 0) > 0))
      if (missing.length >= 3) {
        alerts.push({
          id: `cat-missing-${pid}`,
          level: 'info',
          title: `${pname} 有 ${missing.length} 类成本完全没录`,
          detail: `已录成本只覆盖 ${CORE_CATEGORIES.length - missing.length}/${CORE_CATEGORIES.length} 类，缺：${missing.map((m) => m.label).join('、')}。`,
          action: '补齐后再评估这个项目的真实利润',
          projectId: pid,
          projectName: pname,
          impact: total,
        })
      }
    }

    // ---- 4. 单笔异常：一笔吃掉合同额 30% 以上（且不低于 5 万），才值得停下来核对 ----
    if (contract > 0) {
      const threshold = Math.max(contract * 0.3, 50000)
      const odd = list.filter((c) => (c.amount || 0) > threshold)
      for (const c of odd.slice(0, 2)) {
        alerts.push({
          id: `single-odd-${c.id}`,
          level: 'warn',
          title: `${pname} 有一笔成本占合同额 ${pct(((c.amount || 0) / contract) * 100)}`,
          detail: `${c.title} ${money(c.amount || 0)}（${c.date}）。单笔金额异常大，先确认是不是录错或含税重复。`,
          action: '打开这条成本核对原始票据',
          projectId: pid,
          projectName: pname,
          impact: c.amount || 0,
        })
      }
    }

    // ---- 5. 回款逾期：钱在别人口袋里超过 30 天 ----
    const overdue = payments.filter((pay) => {
      if (pay.projectId !== pid) return false
      if ((pay.received || 0) >= (pay.amount || 0)) return false
      if (!pay.planDate) return false
      const days = Math.floor((new Date(today).getTime() - new Date(pay.planDate).getTime()) / 86400000)
      return days > 30
    })
    if (overdue.length) {
      const unpaid = overdue.reduce((a, p) => a + Math.max(0, (p.amount || 0) - (p.received || 0)), 0)
      alerts.push({
        id: `pay-overdue-${pid}`,
        level: 'warn',
        title: `${pname} 有 ${overdue.length} 笔回款逾期超 30 天`,
        detail: `未收合计 ${money(unpaid)}，最早计划收款日 ${overdue.map((p) => p.planDate).sort()[0]}。`,
        action: '去结算台账生成催款清单',
        projectId: pid,
        projectName: pname,
        impact: unpaid,
      })
    }
  }

  return alerts.sort((a, b) => LEVEL_WEIGHT[a.level] - LEVEL_WEIGHT[b.level] || b.impact - a.impact)
}

export function alertSummary(alerts: CostAlert[]) {
  return {
    total: alerts.length,
    risk: alerts.filter((a) => a.level === 'risk').length,
    warn: alerts.filter((a) => a.level === 'warn').length,
    info: alerts.filter((a) => a.level === 'info').length,
  }
}