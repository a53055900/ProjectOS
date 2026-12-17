import { db } from '@/database'
import { n2 } from '@/utils'
import type { CostCategory, CostSourceType, ProjectCost } from '@/models'

/**
 * 自动化引擎
 * 模式：业务动作 → 事件 → 规则 → 生成（成本 / 进度 / 预警）
 *
 * 三条铁律：
 * 1. 幂等 —— 生成记录使用确定性 id（cost_${sourceType}_${sourceId}），重复触发只更新
 * 2. 可追溯 —— 每条记录必带 sourceId + sourceType，UI 可跳回原始单据
 * 3. 人工优先 —— 被人工改动过的自动记录（origin='manual'）不再被覆盖
 */

/** 幂等写入一条「自动生成」的成本 */
export async function upsertAutoCost(input: {
  projectId: string
  category: CostCategory
  amount: number
  date: string
  title: string
  sourceId: string
  sourceType: CostSourceType
  remark?: string
  relatedId?: string
}): Promise<ProjectCost | undefined> {
  if (!input.projectId || !Number.isFinite(input.amount)) return undefined
  // 金额为 0 不建成本：服务端要求 amount > 0，硬推会被拒并留下一条只在本地存在的记录
  if (n2(input.amount) <= 0) return undefined
  const id = `cost_${input.sourceType}_${input.sourceId}`
  const now = new Date().toISOString()
  const cur = await db.costs.get(id)
  if (cur && cur.origin === 'manual') return cur
  const rec: ProjectCost = {
    id,
    projectId: input.projectId,
    category: input.category,
    amount: n2(input.amount),
    date: input.date,
    title: input.title,
    remark: input.remark,
    sourceId: input.sourceId,
    sourceType: input.sourceType,
    origin: 'auto',
    relatedId: input.relatedId,
    createdAt: cur?.createdAt ?? now,
    updatedAt: now,
  }
  await db.costs.put(rec)
  return rec
}

/** 撤销一条自动成本（原始单据删除时） */
export async function removeAutoCost(sourceType: CostSourceType, sourceId: string): Promise<void> {
  const id = `cost_${sourceType}_${sourceId}`
  const cur = await db.costs.get(id)
  if (cur && cur.origin !== 'manual') await db.costs.delete(id)
}

/** 取某员工在某项目的小时单价：员工单价优先，回落项目基准价 */
export async function hourRateOf(employeeId: string, projectId: string): Promise<number> {
  const [emp, prj] = await Promise.all([db.employees.get(employeeId), db.projects.get(projectId)])
  if (emp?.hourRate) return emp.hourRate
  return prj?.hourRate ?? 0
}

export type AutomationEvent =
  | { type: 'report:saved'; reportId: string }
  | { type: 'report:removed'; reportId: string; projectId: string; employeeId: string }
  | { type: 'device:saved'; deviceId: string }
  | { type: 'device:removed'; deviceId: string; projectId?: string }
  | { type: 'ticket:saved'; ticketId: string }
  | { type: 'ticket:removed'; ticketId: string }
  | { type: 'issue:saved'; issueId: string }
  | { type: 'issue:removed'; issueId: string; projectId: string }
  | { type: 'change:approved'; changeId: string }
  | { type: 'delay:approved'; delayId: string }
  | { type: 'delay:revoked'; delayId: string }
  | { type: 'acceptance:passed'; acceptanceId: string }
  | { type: 'project:recalc'; projectId: string }
  | { type: 'bom:recalc'; projectId: string }

/** 广播自动化事件，供页面（报表中心 / 图表分析 / 工作台）监听后局部刷新 */
export const AUTOMATION_EVENT = 'automation:event'

function broadcast(event: AutomationEvent): void {
  if (typeof window === 'undefined') return
  try {
    window.dispatchEvent(new CustomEvent(AUTOMATION_EVENT, { detail: event }))
  } catch {
    /* 非 Window 环境忽略 */
  }
}

export async function dispatch(event: AutomationEvent): Promise<void> {
  // 规则按需懒加载，避免循环依赖
  const rules = await import('./rules')
  try {
    switch (event.type) {
    case 'report:saved':
      await rules.onReportSaved(event.reportId)
      break
    case 'report:removed':
      await rules.onReportRemoved(event)
      break
    case 'device:saved':
      await rules.onDeviceSaved(event.deviceId)
      break
    case 'device:removed':
      await rules.onDeviceRemoved(event)
      break
    case 'ticket:saved':
      await rules.onTicketSaved(event.ticketId)
      break
    case 'ticket:removed':
      await rules.onTicketRemoved(event.ticketId)
      break
    case 'issue:saved':
      await rules.onIssueSaved(event.issueId)
      break
    case 'issue:removed':
      await rules.onIssueRemoved(event)
      break
    case 'change:approved':
      await rules.onChangeApproved(event.changeId)
      break
    case 'delay:approved':
      await rules.onDelayApproved(event.delayId)
      break
    case 'delay:revoked':
      await rules.onDelayRevoked(event.delayId)
      break
    case 'acceptance:passed':
      await rules.onAcceptancePassed(event.acceptanceId)
      break
    case 'project:recalc':
      await rules.recalcProjectProgress(event.projectId)
      break
    case 'bom:recalc':
      await rules.recalcBom(event.projectId)
      break
    }
  } catch (e) {
    /* 自动化是尽力而为：某条规则因权限/网络失败，不能把整页带崩 */
    console.warn('[automation] 规则执行失败（已忽略）', event.type, e)
  } finally {
    // 无论规则成功与否都广播，让监听页面有机会刷新到最新数据
    broadcast(event)
  }
}
