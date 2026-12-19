import { db } from '@/database'
import { upsertAutoCost, removeAutoCost, type AutomationEvent } from './engine'
import { getStoredServerSession } from '@/data/serverSession'

/**
 * 一线员工（worker）只有部分模块的编辑权，写不进去的副作用要直接跳过，
 * 否则一条日报保存会连带整页渲染报错。
 */
function canEditModule(module: 'cost' | 'employee' | 'project'): boolean {
  const session = getStoredServerSession()
  if (!session || session.role !== 'worker') return true
  const permissions = session.permissions
  if (!permissions) return false
  return permissions.edit.includes(module)
}
import { auditService } from '@/services/auditService'
import { addDays, clamp, n2, TODAY } from '@/utils'
import { DEFAULT_PHASE_WEIGHT } from '@/constants'

/**
 * 服务端重算的注入点。
 *
 * rules.ts 同时被浏览器和服务端（boot 补丁）打包，绝对不能在模块顶层
 * import 浏览器专属模块（fetch / import.meta.env），否则后端会启动即崩。
 * 因此这里只留一个可注入的回调，浏览器入口 main.ts 负责注册真实实现。
 */
let remoteRecalc: ((projectId: string) => Promise<number>) | null = null
export function setRemoteRecalc(fn: (projectId: string) => Promise<number>): void {
  remoteRecalc = fn
}
import type { BomItem, Device, Project, ProjectPhase, Task } from '@/models'

/** 已到货 / 已安装 / 已调试 / 已验收 的状态集合 */
const ARRIVED = ['arrived', 'stock', 'configured', 'installed', 'debugging', 'accepted', 'fault', 'scrapped']
const INSTALLED = ['installed', 'debugging', 'accepted', 'fault']
const DEBUGGED = ['debugging', 'accepted']
const ACCEPTED = ['accepted']

/* ============================================================
   规则 1：日报保存 → 人工成本入账 + 项目成员同步 + 任务启动
   ============================================================ */
export async function onReportSaved(reportId: string): Promise<void> {
  const r = await db.reports.get(reportId)
  if (!r?.projectId) return

  // ① 人工成本 = 工时 × 单价：已改为服务端在日报落库后统一记账
  //    （patches/labor.cjs），谁提交都只写一次，客户端不再重复入账。

  // ② 项目成员单一数据源：日报即事实（P1-12）
  //    双写：员工→项目 同时也 项目→成员，保证任意一端查询都不会漏
  if (canEditModule('employee') && r.employeeId) {
    const emp = await db.employees.get(r.employeeId)
    if (emp && !emp.projectIds.includes(r.projectId)) {
      await db.employees.put({ ...emp, projectIds: [...emp.projectIds, r.projectId], updatedAt: new Date().toISOString() })
    }
  }
  if (canEditModule('project')) {
    const project = await db.projects.get(r.projectId)
    if (project && r.employeeId && !project.memberIds?.includes(r.employeeId)) {
      await db.projects.put({
        ...project,
        memberIds: [...(project.memberIds ?? []), r.employeeId],
        updatedAt: new Date().toISOString(),
      })
    }
  }

  // ③ 日报引用的任务自动从「未开始」转「进行中」（P1-18）
  for (const tid of r.taskIds ?? []) {
    const t = await db.tasks.get(tid)
    if (t && t.status === 'todo') {
      await db.tasks.put({ ...t, status: 'doing', updatedAt: new Date().toISOString() })
    }
  }

  if (canEditModule('project')) await recalcProjectProgress(r.projectId)
}

export async function onReportRemoved(e: Extract<AutomationEvent, { type: 'report:removed' }>): Promise<void> {
  // 人工成本由服务端在日报删除时冲销（patches/labor.cjs）
  if (e.projectId && canEditModule('project')) await recalcProjectProgress(e.projectId)
}

/* ============================================================
   规则 2：设备保存 → 设备成本入账 + BOM 四率回写
   ============================================================ */
export async function onDeviceSaved(deviceId: string): Promise<void> {
  const d = await db.devices.get(deviceId)
  if (!d) return
  if (d.projectId && d.price > 0) {
    await upsertAutoCost({
      projectId: d.projectId,
      category: 'device',
      amount: d.price,
      date: d.installDate || d.arrivedAt || TODAY(),
      title: `设备 · ${d.name}`,
      remark: [d.brand, d.model].filter(Boolean).join(' '),
      sourceId: d.id,
      sourceType: 'device',
    })
  }
  if (d.projectId) {
    await recalcBom(d.projectId)
    await recalcProjectProgress(d.projectId)
  }
}

export async function onDeviceRemoved(e: Extract<AutomationEvent, { type: 'device:removed' }>): Promise<void> {
  await removeAutoCost('device', e.deviceId)
  if (e.projectId) {
    await recalcBom(e.projectId)
    await recalcProjectProgress(e.projectId)
  }
}

/* ============================================================
   规则 3：售后工单 → 维修成本入账（P1-15）
   ============================================================ */
export async function onTicketSaved(ticketId: string): Promise<void> {
  const t = await db.tickets.get(ticketId)
  if (!t?.projectId) return
  if (t.cost > 0) {
    await upsertAutoCost({
      projectId: t.projectId,
      category: 'other',
      amount: t.cost,
      date: t.handleAt || t.reportedAt,
      title: `售后 · ${t.code}`,
      remark: t.problem,
      sourceId: t.id,
      sourceType: 'ticket',
      relatedId: t.deviceId,
    })
  } else {
    await removeAutoCost('ticket', t.id)
  }
}

export async function onTicketRemoved(ticketId: string): Promise<void> {
  await removeAutoCost('ticket', ticketId)
}

/* ============================================================
   规则 3.5：问题整改 → 整改花费入账（P0-8 闭环）
   ============================================================ */
export async function onIssueSaved(issueId: string): Promise<void> {
  const i = await db.issues.get(issueId)
  if (!i?.projectId) return
  if ((i.rectifyCost ?? 0) > 0) {
    await upsertAutoCost({
      projectId: i.projectId,
      category: 'other',
      amount: i.rectifyCost ?? 0,
      date: i.closedAt || i.solvedAt || i.foundAt,
      title: `整改 · ${i.title}`,
      remark: i.solution,
      sourceId: i.id,
      sourceType: 'issue',
    })
  } else {
    await removeAutoCost('issue', i.id)
  }
}

export async function onIssueRemoved(e: Extract<AutomationEvent, { type: 'issue:removed' }>): Promise<void> {
  await removeAutoCost('issue', e.issueId)
}

/* ============================================================
   规则 4：变更审批通过 → 回写合同金额 / 工期 / 成本（P1-3）
   ============================================================ */
export async function onChangeApproved(changeId: string): Promise<void> {
  const c = await db.changes.get(changeId)
  if (!c || c.status !== 'approved') return
  const p = await db.projects.get(c.projectId)
  if (!p) return

  const before = `合同额 ${p.contractAmount} · 结束日 ${p.endDate}`
  const contractAmount = Math.max(0, p.contractAmount + (c.amountImpact || 0))
  const endDate = c.daysImpact ? addDays(p.endDate, c.daysImpact) : p.endDate
  await db.projects.put({ ...p, contractAmount, endDate, updatedAt: new Date().toISOString() })

  if (c.type === 'cost' && c.amountImpact) {
    await upsertAutoCost({
      projectId: c.projectId,
      category: 'other',
      amount: Math.abs(c.amountImpact),
      date: c.date,
      title: `变更增补 · ${c.title}`,
      remark: c.reason,
      sourceId: c.id,
      sourceType: 'change',
    })
  }

  await auditService.log({
    entity: 'project',
    entityId: p.id,
    action: 'approve',
    before,
    after: `合同额 ${contractAmount} · 结束日 ${endDate}`,
    operatorId: c.approver,
    operatorName: c.approver || '变更审批',
  })
  await recalcProjectProgress(p.id)
}

/* ============================================================
   规则 4.5：延期审批通过 → 回写项目计划完成日（P2）
   审批通过的延期单即事实，但只允许「往后延」：
   - 延期至早于当前计划结束日时，仅留痕、不动日期（避免把计划提前）
   - 顺延同时平移各阶段结束日，并重算进度与延期标记
   ============================================================ */

/** 两个日期相差的自然日（b - a），解析失败返回 0 */
function dayGap(a: string, b: string): number {
  const ta = new Date(`${a}T00:00:00`).getTime()
  const tb = new Date(`${b}T00:00:00`).getTime()
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 0
  return Math.round((tb - ta) / 86400000)
}

/** 项目计划整体平移：结束日晚于原结束日的阶段跟着挪，避免阶段比项目还晚 */
function shiftPhases(phases: ProjectPhase[], anchor: string, delta: number): ProjectPhase[] {
  if (!delta) return phases
  return phases.map((ph) => {
    // 结束日「等于原计划完成日」的阶段就是收尾段，必须一起挪（否则阶段比项目还早结束）
    const end = ph.end && ph.end >= anchor ? addDays(ph.end, delta) : ph.end
    const start = ph.start && ph.start > anchor ? addDays(ph.start, delta) : ph.start
    return { ...ph, start, end }
  })
}

export async function onDelayApproved(delayId: string): Promise<void> {
  const d = await db.delays.get(delayId)
  if (!d || d.status !== 'approved') return
  const p = await db.projects.get(d.projectId)
  if (!p) return
  const prevEnd = p.endDate || ''
  const target = d.expectEndDate
  if (!target) return

  if (prevEnd && target <= prevEnd) {
    await auditService.log({
      entity: 'project',
      entityId: p.id,
      action: 'update',
      before: `计划结束 ${prevEnd}`,
      after: `延期单 ${d.id} 的日期 ${target} 不晚于当前计划，未改动项目日期（仅留痕）`,
      operatorId: d.approver,
      operatorName: d.approver || '延期审批',
    })
    return
  }

  const delta = prevEnd ? dayGap(prevEnd, target) : 0
  const phases = shiftPhases(p.phases ?? [], prevEnd, delta)
  // 基线只写一次：第一次延期前的原计划，之后不再被覆盖（09 包：延期留历史）
  const baselineEndDate = p.baselineEndDate || prevEnd || ''
  await db.projects.put({
    ...p,
    endDate: target,
    baselineEndDate,
    phases,
    updatedAt: new Date().toISOString(),
  })
  await auditService.log({
    entity: 'project',
    entityId: p.id,
    action: 'update',
    before: `计划结束 ${prevEnd || '未设置'}`,
    after: `延期审批通过 · 顺延至 ${target}（${d.days} 天，责任：${d.responsible}${delta ? `，阶段同步平移 ${delta} 天` : ''}）`,
    operatorId: d.approver,
    operatorName: d.approver || '延期审批',
  })
  await recalcProjectProgress(p.id)
}

/* ============================================================
   规则 4.5b：已批准的延期作废 → 项目计划回退
   只有当「当前项目结束日仍是这张单顺延出来的」才回退，
   否则说明后面还有更晚的已批准延期，不能被旧单拉回去。
   ============================================================ */
export async function onDelayRevoked(delayId: string): Promise<void> {
  const d = await db.delays.get(delayId)
  if (!d || d.status !== 'revoked') return
  const p = await db.projects.get(d.projectId)
  if (!p) return
  const prevEnd = p.endDate || ''
  if (prevEnd !== d.expectEndDate) return
  const others = (await db.delays.where('projectId').equals(d.projectId).toArray())
    .filter((x) => x.status === 'approved' && x.id !== d.id)
  const latest = others.map((x) => x.expectEndDate).filter(Boolean).sort().pop()
  const next = latest && latest > (d.planEndDate || '') ? latest : d.planEndDate
  if (!next || next === prevEnd) return
  /**
   * 阶段要不要跟着回退，取决于它是不是「跟着这张单顺延过」：
   * 收尾阶段结束日 == 当前项目结束日 → 说明当时一起平移过，现在按同样差值退回去；
   * 对不上（老数据、手工改过）→ 不动阶段，只改项目结束日，避免把阶段推得更乱。
   */
  const lastPhaseEnd = (p.phases ?? []).reduce((a, ph) => (ph.end > a ? ph.end : a), '')
  const delta = dayGap(prevEnd, next)
  const aligned = Boolean(lastPhaseEnd) && dayGap(lastPhaseEnd, prevEnd) === 0
  const phases = aligned ? shiftPhases(p.phases ?? [], prevEnd, delta) : (p.phases ?? [])
  await db.projects.put({ ...p, endDate: next, phases, updatedAt: new Date().toISOString() })
  await auditService.log({
    entity: 'project',
    entityId: p.id,
    action: 'update',
    before: `计划结束 ${prevEnd}`,
    after: `延期单作废，计划回退至 ${next}`,
    operatorId: d.approver,
    operatorName: d.approver || '延期审批',
  })
  await recalcProjectProgress(p.id)
}

/* ============================================================
   规则 4.6：甲方验收通过 → 项目自动进入「已完工」+ 生成项目总结档案（P3/P4）
   验收通过即事实：项目状态 accepting → completed，
   同步聚合项目关键指标写入项目档案，避免项目经理手工编写总结。
   售后工单等已通过 projectId 关联，无需重复录入。
   ============================================================ */
export async function onAcceptancePassed(acceptanceId: string): Promise<void> {
  const a = await db.acceptances.get(acceptanceId)
  if (!a || a.type !== 'client' || a.result !== 'pass') return
  const p = await db.projects.get(a.projectId)
  if (!p || p.status === 'completed') return
  const before = `状态 ${p.status}`

  // 1) 项目状态置为已完成
  await db.projects.put({ ...p, status: 'completed', updatedAt: new Date().toISOString() })

  // 2) 同步生成项目总结档案（自动聚合关键数据，留痕可查）
  const [tasks, reports, devices, costs, materials, photos, docs, changes, surveys, risks, issues] = await Promise.all([
    db.tasks.where('projectId').equals(a.projectId).toArray(),
    db.reports.where('projectId').equals(a.projectId).toArray(),
    db.devices.where('projectId').equals(a.projectId).toArray(),
    db.costs.where('projectId').equals(a.projectId).toArray(),
    db.materials.filter((m) => m.projectId === a.projectId).toArray(),
    db.photos.where('projectId').equals(a.projectId).toArray(),
    db.docs.where('projectId').equals(a.projectId).toArray(),
    db.changes.where('projectId').equals(a.projectId).toArray(),
    db.surveys.where('projectId').equals(a.projectId).toArray(),
    db.risks.where('projectId').equals(a.projectId).toArray(),
    db.issues.where('projectId').equals(a.projectId).toArray(),
  ])

  const totalHours = n2(reports.reduce((s, r) => s + (r.hours || 0), 0))
  const totalCost = n2(costs.reduce((s, c) => s + c.amount, 0))
  const profit = n2(p.contractAmount - totalCost)
  const rate = p.contractAmount > 0 ? n2((profit / p.contractAmount) * 100) : 0

  const md = [
    `# ${p.name} · 项目总结`,
    ``,
    `- 项目编号：${p.code}`,
    `- 建设单位：${p.customer}`,
    `- 施工单位：${p.contractor}`,
    `- 计划周期：${p.startDate} → ${p.endDate}`,
    `- 实际周期：${p.actualStart ?? p.startDate} → ${a.date}`,
    `- 合同金额：¥${p.contractAmount.toLocaleString()}`,
    `- 累计成本：¥${totalCost.toLocaleString()}`,
    `- 项目利润：¥${profit.toLocaleString()}（${rate}%）`,
    `- 验收日期：${a.date}`,
    `- 验收人员：${(a.memberIds ?? []).length} 人`,
    ``,
    `## 工作量`,
    `- 施工任务：${tasks.length} 个（已完成 ${tasks.filter((t) => t.status === 'done').length}）`,
    `- 日报数量：${reports.length} 条（累计工时 ${totalHours} h）`,
    `- 设备：${devices.length} 台（已安装 ${devices.filter((d) => ['installed', 'debugging', 'accepted'].includes(d.status)).length}）`,
    `- 材料：${materials.length} 种`,
    `- 照片：${photos.length} 张`,
    `- 资料：${docs.length} 份`,
    ``,
    `## 关键事件`,
    `- 现场勘察：${surveys.length} 次`,
    `- 项目变更：${changes.length} 次（已批准 ${changes.filter((c) => c.status === 'approved').length}）`,
    `- 风险台账：${risks.length} 条（高/严重 ${risks.filter((r) => r.level === 'high' || r.level === 'severe').length}）`,
    `- 问题整改：${issues.length} 个（已关闭 ${issues.filter((i) => i.status === 'closed').length}）`,
    ``,
    `_本档案由系统自动生成于 ${new Date().toISOString().slice(0, 19).replace('T', ' ')}_`,
  ].join('\n')

  const blobId = `blob_summary_${a.projectId}_${Date.now().toString(36)}`
  const now = new Date().toISOString()
  await db.blobs.put({
    id: blobId,
    name: `${p.name} · 项目总结.md`,
    mime: 'text/markdown',
    size: md.length,
    blob: new Blob([md], { type: 'text/markdown' }),
    createdAt: now,
  })
  await db.docs.put({
    id: `doc_summary_${a.projectId}`,
    projectId: a.projectId,
    name: `${p.name} · 项目总结.md`,
    category: 'log',
    fileId: blobId,
    size: md.length,
    mime: 'text/markdown',
    uploadedAt: now,
    remark: `验收通过自动生成 · 合同 ¥${p.contractAmount.toLocaleString()} · 利润 ¥${profit.toLocaleString()}`,
    createdAt: now,
    updatedAt: now,
  })

  await auditService.log({
    entity: 'project',
    entityId: p.id,
    action: 'update',
    before,
    after: '甲方验收通过 → 已完工 + 项目总结已生成',
    operatorName: '验收',
  })
}

/* ============================================================
   规则 5：BOM 四率回写（P0-5）
   数据来源优先级：设备台账 > 施工量/采购到货
   ============================================================ */
export async function recalcBom(projectId: string): Promise<void> {
  const [items, devices, workQty, orderItems, inspections] = await Promise.all([ 
    db.bomItems.where('projectId').equals(projectId).toArray(),
    db.devices.where('projectId').equals(projectId).toArray(),
    db.workQty.where('projectId').equals(projectId).toArray(),
    db.orderItems.toArray(),
    db.acceptances.where('projectId').equals(projectId).toArray(),
  ])
  if (!items.length) return

  const now = new Date().toISOString()
  const updates: BomItem[] = items.map((it) => {
    const own = devices.filter((d) => d.bomItemId === it.id)
    const wq = workQty.filter((w) => w.bomItemId === it.id)
    const oi = orderItems.filter((o) => o.bomItemId === it.id)
    const fromOrders = oi.reduce((a, o) => a + (o.receivedQty || 0), 0)
    const fromWork = wq.reduce((a, w) => a + (w.quantity || 0), 0)

    const count = (set: string[]) => own.filter((d) => set.includes(d.status)).length
    return {
      ...it,
      arrivedQty: Math.max(count(ARRIVED), fromOrders),
      installedQty: Math.max(count(INSTALLED), fromWork),
      debuggedQty: count(DEBUGGED),
      acceptedQty: Math.max(count(ACCEPTED), ...inspections.filter(a=>a.bomItemId===it.id && a.result==='pass').map(a=>a.pointQty||0)),
      updatedAt: now,
    }
  })
  await db.bomItems.bulkPut(updates)
}

/** 四率（供驾驶舱 / 报表） */
export function rateOf(item: BomItem) {
  const p = item.planQty || 0
  const r = (n: number) => (p > 0 ? n2((n / p) * 100) : 0)
  return {
    planQty: p,
    arrived: r(item.arrivedQty),
    installed: r(item.installedQty),
    debugged: r(item.debuggedQty),
    accepted: r(item.acceptedQty),
    arrivedQty: item.arrivedQty,
    installedQty: item.installedQty,
    debuggedQty: item.debuggedQty,
    acceptedQty: item.acceptedQty,
  }
}

/* ============================================================
   规则 6：项目进度加权自动计算（P0-6）
   任务 → 阶段（按权重） → 项目（按阶段权重）
   阶段无任务时，尝试用 BOM 四率推导（采购/安装/调试/验收）
   ============================================================ */
function bomDerivedProgress(phaseName: string, rates: { arrived: number; installed: number; debugged: number; accepted: number }[]): number | null {
  if (!rates.length) return null
  const avg = (k: 'arrived' | 'installed' | 'debugged' | 'accepted') =>
    rates.reduce((a, r) => a + r[k], 0) / rates.length
  if (/采购|供货|到货/.test(phaseName)) return avg('arrived')
  if (/安装|施工|布线/.test(phaseName)) return avg('installed')
  if (/调试|联调|配置/.test(phaseName)) return avg('debugged')
  if (/验收|竣工/.test(phaseName)) return avg('accepted')
  return null
}

function taskDuration(t: Task): number {
  const d = new Date(t.dueDate).getTime() - new Date(t.startDate).getTime()
  return Math.max(1, Math.round(d / 86400000))
}

export async function computeAutoProgress(projectId: string): Promise<number> {
  const [project, tasks, bomItems] = await Promise.all([
    db.projects.get(projectId),
    db.tasks.where('projectId').equals(projectId).toArray(),
    db.bomItems.where('projectId').equals(projectId).toArray(),
  ])
  if (!project) return 0
  const rates = bomItems.map(rateOf)
  const live = tasks.filter((t) => t.status !== 'canceled')

  // 无阶段：直接用任务加权平均
  if (!project.phases?.length) {
    if (!live.length) return project.autoProgress ?? project.progress ?? 0
    const total = live.reduce((a, t) => a + (t.weight ?? taskDuration(t)), 0)
    return clamp(n2(live.reduce((a, t) => a + (t.weight ?? taskDuration(t)) * (t.progress || 0), 0) / (total || 1)))
  }

  let wSum = 0
  let pSum = 0
  for (const ph of project.phases) {
    const phaseTasks = live.filter((t) => t.phaseId === ph.id)
    let value: number | null = null
    if (phaseTasks.length) {
      const tw = phaseTasks.reduce((a, t) => a + (t.weight ?? taskDuration(t)), 0)
      value = phaseTasks.reduce((a, t) => a + (t.weight ?? taskDuration(t)) * (t.progress || 0), 0) / (tw || 1)
    } else if (ph.status === 'done') {
      value = 100
    } else if (ph.status === 'todo' && !bomItems.length) {
      value = 0
    } else {
      value = bomDerivedProgress(ph.name, rates)
      // BOM 也没覆盖到时，保留阶段上手工填的值
      if (value === null) value = ph.progress || 0
    }
    const w = ph.weight ?? DEFAULT_PHASE_WEIGHT[ph.name] ?? 10
    wSum += w
    pSum += w * clamp(n2(value))
  }
  return wSum ? clamp(n2(pSum / wSum)) : project.progress ?? 0
}

/** 重算并写回项目（含阶段进度回写 + 留痕） */
export async function recalcProjectProgress(projectId: string, operator?: { id?: string; name?: string }): Promise<number> {
  /**
   * 服务端优先（P0）：进度是多家终端共写的一列，前端算完再「整对象 put」回去，
   * 等于用一份可能过期的快照覆盖别人刚写的值（关页面漏更新、两人同时改互相抹）。
   * 生产环境直接让服务端算并只 UPDATE 该改的列；本地模式（仅测试）保留原实现。
   */
  if (remoteRecalc) {
    try {
      return await remoteRecalc(projectId)
    } catch (e) {
      console.warn('[automation] 服务端重算失败', e)
      return 0
    }
  }
  const [project, tasks] = await Promise.all([db.projects.get(projectId), db.tasks.where('projectId').equals(projectId).toArray()])
  if (!project) return 0
  const live = tasks.filter((t) => t.status !== 'canceled')

  // 阶段进度：由其下任务加权推导
  const phases = (project.phases ?? []).map((ph) => {
    const own = live.filter((t) => t.phaseId === ph.id)
    if (!own.length) return ph
    const tw = own.reduce((a, t) => a + (t.weight ?? taskDuration(t)), 0)
    const v = clamp(n2(own.reduce((a, t) => a + (t.weight ?? taskDuration(t)) * (t.progress || 0), 0) / (tw || 1)))
    return { ...ph, progress: v, status: (v >= 100 ? 'done' : v > 0 ? 'doing' : ph.status) as Project['phases'][number]['status'] }
  })

  const autoProgress = await computeAutoProgress(projectId)
  const mode = project.progressMode ?? 'auto'
  const progress = mode === 'manual' && project.manualProgress != null ? project.manualProgress : autoProgress

  // 已回款自动聚合：回款记录即事实，不人工填写（P1-1）
  const pays = await db.payments.where('projectId').equals(projectId).toArray()
  const paidAmount = n2(pays.reduce((a, p) => a + (p.received || 0), 0))

  await db.projects.put({
    ...project,
    phases,
    autoProgress,
    progress,
    paidAmount,
    updatedAt: new Date().toISOString(),
  })
  if (Math.abs((project.progress ?? 0) - progress) >= 1) {
    await auditService.log({
      entity: 'project',
      entityId: projectId,
      action: 'recalc',
      before: `原进度 ${project.progress ?? 0}%`,
      after: `自动进度 ${autoProgress}%${mode === 'manual' ? ` → 人工锁定 ${progress}%` : ''}`,
      operatorId: operator?.id,
      operatorName: operator?.name,
    })
  }
  return progress
}

/** 人工锁定进度（P0-6：必须记录自动值 / 人工值 / 原因 / 时间 / 人） */
export async function setManualProgress(input: {
  projectId: string
  value: number
  reason?: string
  operatorId?: string
  operatorName?: string
}): Promise<void> {
  const p = await db.projects.get(input.projectId)
  if (!p) return
  const autoValue = await computeAutoProgress(input.projectId)
  const now = new Date().toISOString()
  await db.projects.put({
    ...p,
    autoProgress: autoValue,
    manualProgress: clamp(input.value),
    manualReason: input.reason,
    progressMode: 'manual',
    progress: clamp(input.value),
    updatedAt: now,
  })
  await db.progressLogs.put({
    id: `plog_${input.projectId}_${Date.now().toString(36)}`,
    projectId: input.projectId,
    autoValue,
    manualValue: clamp(input.value),
    reason: input.reason,
    operatorId: input.operatorId,
    operatorName: input.operatorName,
    at: now,
    createdAt: now,
    updatedAt: now,
  })
  await auditService.log({
    entity: 'project',
    entityId: input.projectId,
    action: 'update',
    before: `自动进度 ${autoValue}%`,
    after: `人工锁定 ${clamp(input.value)}%`,
    operatorId: input.operatorId,
    operatorName: input.operatorName,
  })
}

/** 恢复为自动进度 */
export async function clearManualProgress(projectId: string, operatorId?: string, operatorName?: string): Promise<void> {
  const p = await db.projects.get(projectId)
  if (!p) return
  const autoValue = await computeAutoProgress(projectId)
  await db.projects.put({
    ...p,
    progressMode: 'auto',
    manualProgress: undefined,
    manualReason: undefined,
    autoProgress: autoValue,
    progress: autoValue,
    updatedAt: new Date().toISOString(),
  })
  await auditService.log({
    entity: 'project',
    entityId: projectId,
    action: 'recalc',
    after: `恢复自动进度 ${autoValue}%`,
    operatorId,
    operatorName,
  })
}

/* ============================================================
   规则 8：全量重建自动成本（P0-4）
   清掉所有 origin='auto' 的成本，按业务单据重新生成。
   人工录入（origin='manual'）的成本一律保留，不被覆盖。
   ============================================================ */
export async function rebuildAllAutoCosts(): Promise<number> {
  const [auto, reports, devices, txs, materials, tickets, emps, projects] = await Promise.all([
    db.costs.filter((c) => c.origin === 'auto').toArray(),
    db.reports.toArray(),
    db.devices.toArray(),
    db.stockTx.toArray(),
    db.materials.toArray(),
    db.tickets.toArray(),
    db.employees.toArray(),
    db.projects.toArray(),
  ])
  /**
   * 生产（remote）环境下有两类自动成本：
   *  - 前端生成的，id 形如 cost_<sourceType>_<sourceId>（下划线）
   *  - 服务端补丁生成的，id 形如 cost-<时间>-<随机>（连字符）
   * 只有前者属于本函数职责，后者必须原样保留，否则会把服务端权威账删掉。
   */
  // 注意：这里不能 import dataMode —— 它读 import.meta.env，后端 bundle 里会启动即崩。
  // 后端进程（无 window）恒为服务端权威；浏览器端以"已登录服务端会话"为准。
  const remote = typeof window === 'undefined' || getStoredServerSession() !== null
  const removable = remote ? auto.filter((c) => c.id.startsWith('cost_')) : auto
  if (removable.length) await db.costs.bulkDelete(removable.map((c) => c.id))

  const rate = new Map(emps.map((e) => [e.id, e.hourRate ?? 0]))
  const name = new Map(emps.map((e) => [e.id, e.name]))
  const prjRate = new Map(projects.map((p) => [p.id, p.hourRate ?? 0]))
  const mat = new Map(materials.map((m) => [m.id, m]))
  let n = 0

  // ① 人工：日报工时 × 单价（生产环境由服务端 patches/labor.cjs 记，前端不重复写）
  for (const r of remote ? [] : reports) {
    if (!r?.projectId || !(r.hours > 0)) continue
    const hr = rate.get(r.employeeId) || prjRate.get(r.projectId) || 0
    await upsertAutoCost({
      projectId: r.projectId,
      category: 'labor',
      amount: r.hours * hr,
      date: r.date,
      title: `人工 · ${name.get(r.employeeId) ?? '未知'} ${r.date}`,
      remark: `${r.hours}h × ¥${hr}`,
      sourceId: r.id,
      sourceType: 'report',
    })
    n++
  }

  // ② 设备：有项目归属且有单价
  for (const d of devices) {
    if (!d.projectId || !(d.price > 0)) continue
    await upsertAutoCost({
      projectId: d.projectId,
      category: 'device',
      amount: d.price,
      date: d.installDate || d.arrivedAt || TODAY(),
      title: `设备 · ${d.name}`,
      remark: [d.brand, d.model].filter(Boolean).join(' '),
      sourceId: d.id,
      sourceType: 'device',
    })
    n++
  }

  // ③ 材料：出库流水（生产环境由服务端 patches/cost.cjs 记；领用 issue 同样要算进去）
  for (const t of remote ? [] : txs) {
    if ((t.type !== 'out' && t.type !== 'issue') || !t.projectId) continue
    const m = mat.get(t.materialId)
    await upsertAutoCost({
      projectId: t.projectId,
      category: 'material',
      amount: t.quantity * t.unitPrice,
      date: t.date,
      title: `材料领用 · ${m?.name ?? t.materialId}`,
      remark: `${t.quantity}${m?.unit ?? ''} × ¥${t.unitPrice}`,
      sourceId: t.id,
      sourceType: 'stockTx',
    })
    n++
  }

  // ④ 售后工单
  for (const t of tickets) {
    if (!t.projectId || !(t.cost > 0)) continue
    await upsertAutoCost({
      projectId: t.projectId,
      category: 'other',
      amount: t.cost,
      date: t.handleAt || t.reportedAt,
      title: `售后 · ${t.code}`,
      remark: t.problem,
      sourceId: t.id,
      sourceType: 'ticket',
      relatedId: t.deviceId,
    })
    n++
  }
  return n
}

/** 设备状态变更时同步生命周期时间戳 */
export async function stampDeviceStage(d: Device): Promise<Device> {
  const now = TODAY()
  return {
    ...d,
    arrivedAt: d.arrivedAt ?? (ARRIVED.includes(d.status) ? now : undefined),
    installDate: d.installDate ?? (INSTALLED.includes(d.status) ? now : undefined),
    debuggedAt: d.debuggedAt ?? (DEBUGGED.includes(d.status) ? now : undefined),
    acceptedAt: d.acceptedAt ?? (ACCEPTED.includes(d.status) ? now : undefined),
  }
}
