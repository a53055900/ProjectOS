import dayjs from 'dayjs'
import { db } from '@/database'
import { isOverdue, n2, sum } from '@/utils'
import type {
  Contact,
  CostCategory,
  Customer,
  DailyReport,
  Device,
  Employee,
  Issue,
  Payment,
  Project,
  ProjectCost,
  PurchaseOrder,
  PurchaseOrderItem,
  Task,
} from '@/models'
import { cmpText } from '@/utils/sort'

/** 时间维度（P1-9） */
export type TimeGrain = 'day' | 'week' | 'month' | 'quarter' | 'year'

export function grainKey(date: string, grain: TimeGrain): string {
  const d = dayjs(date)
  switch (grain) {
    case 'day':
      return d.format('YYYY-MM-DD')
    case 'week':
      return `${d.startOf('week').format('YYYY-MM-DD')} 周`
    case 'month':
      return d.format('YYYY-MM')
    case 'quarter':
      return `${d.format('YYYY')}-Q${Math.floor(d.month() / 3) + 1}`
    case 'year':
      return d.format('YYYY')
  }
}


/**
 * 聚合范围（BI 筛选联动用）
 * 各字段全部可选：传入的表直接复用传入的数组，缺省的表仍从 IndexedDB 全量读取。
 */
export interface CompanyScope {
  projects?: Project[]
  costs?: ProjectCost[]
  payments?: Payment[]
  reports?: DailyReport[]
  devices?: Device[]
  issues?: Issue[]
  employees?: Employee[]
  tasks?: Task[]
  customers?: Customer[]
  orders?: PurchaseOrder[]
  orderItems?: PurchaseOrderItem[]
  contacts?: Contact[]
}

async function loadScope(scope?: CompanyScope) {
  const [
    projects, costs, payments, reports, devices, issues,
    emps, tasks, customers, orders, orderItems, contacts,
  ] = await Promise.all([
    scope?.projects ?? db.projects.toArray(),
    scope?.costs ?? db.costs.toArray(),
    scope?.payments ?? db.payments.toArray(),
    scope?.reports ?? db.reports.toArray(),
    scope?.devices ?? db.devices.toArray(),
    scope?.issues ?? db.issues.toArray(),
    scope?.employees ?? db.employees.toArray(),
    scope?.tasks ?? db.tasks.toArray(),
    scope?.customers ?? db.customers.toArray(),
    scope?.orders ?? db.orders.toArray(),
    scope?.orderItems ?? db.orderItems.toArray(),
    scope?.contacts ?? db.contacts.toArray(),
  ])
  return { projects, costs, payments, reports, devices, issues, emps, tasks, customers, orders, orderItems, contacts }
}
export interface CompanyOverview {
  project: { total: number; building: number; accepting: number; completed: number; delayed: number; risk: number }
  amount: { contract: number; budget: number; received: number; outstanding: number }
  cost: { total: number; byCategory: Record<CostCategory, number> }
  profit: { actual: number; forecast: number; margin: number }
  hours: { total: number; month: number }
  device: { total: number; fault: number; value: number }
  issue: { open: number; overdue: number }
}

export async function companyOverview(scope?: CompanyScope): Promise<CompanyOverview> {
  const { projects, costs, payments, reports, devices, issues } = await loadScope(scope)
  const month = dayjs().format('YYYY-MM')

  const byCategory = costs.reduce((acc, c) => {
    acc[c.category] = (acc[c.category] ?? 0) + c.amount
    return acc
  }, {} as Record<CostCategory, number>)
  const totalCost = n2(sum(costs.map((c) => c.amount)))
  const contract = n2(sum(projects.map((p) => p.contractAmount)))
  const forecastCost = n2(
    sum(
      projects.map((p) => {
        const c = costs.filter((x) => x.projectId === p.id).reduce((a, x) => a + x.amount, 0)
        const prog = p.progress ?? 0
        return prog >= 5 ? c / (prog / 100) : c
      }),
    ),
  )

  return {
    project: {
      total: projects.length,
      building: projects.filter((p) => p.status === 'building').length,
      accepting: projects.filter((p) => p.status === 'accepting').length,
      completed: projects.filter((p) => p.status === 'completed').length,
      delayed: projects.filter((p) => p.status !== 'completed' && p.status !== 'archived' && isOverdue(p.endDate)).length,
      risk: projects.filter((p) => {
        const c = costs.filter((x) => x.projectId === p.id).reduce((a, x) => a + x.amount, 0)
        const b = p.budgetCost ?? 0
        return b > 0 && c / b > 0.9 && (p.progress ?? 0) < 80
      }).length,
    },
    amount: {
      contract,
      budget: n2(sum(projects.map((p) => p.budgetCost ?? 0))),
      received: n2(sum(payments.map((p) => p.received))),
      outstanding: n2(sum(payments.map((p) => p.amount - p.received))),
    },
    cost: { total: totalCost, byCategory },
    profit: {
      actual: n2(contract - totalCost),
      forecast: n2(contract - forecastCost),
      margin: contract ? n2(((contract - totalCost) / contract) * 100) : 0,
    },
    hours: {
      total: n2(sum(reports.map((r) => r.hours))),
      month: n2(sum(reports.filter((r) => (r.date ?? '').slice(0, 7) === month).map((r) => r.hours))),
    },
    device: {
      total: devices.length,
      fault: devices.filter((d) => d.status === 'fault').length,
      value: n2(sum(devices.map((d) => Number(d.price) || 0))),
    },
    issue: {
      open: issues.filter((i) => i.status !== 'closed').length,
      overdue: issues.filter((i) => i.status !== 'closed' && i.dueDate && isOverdue(i.dueDate)).length,
    },
  }
}

/* ============================ 按项目 ============================ */

export interface ProjectRow {
  id: string
  name: string
  code: string
  status: string
  managerId: string
  managerName: string
  customer: string
  contractAmount: number
  budgetCost: number
  actualCost: number
  forecastCost: number
  profit: number
  margin: number
  progress: number
  hours: number
  laborCost: number
  remainDays: number | null
  health: string
}

export async function byProject(scope?: CompanyScope): Promise<ProjectRow[]> {
  const { projects, costs, reports, emps, tasks } = await loadScope(scope)
  const rate = new Map(emps.map((e) => [e.id, e.hourRate]))
  const name = new Map(emps.map((e) => [e.id, e.name]))
  const today = dayjs()

  return projects
    .map((p) => {
      const actualCost = n2(sum(costs.filter((c) => c.projectId === p.id).map((c) => c.amount)))
      const pr = reports.filter((r) => r.projectId === p.id)
      const hours = n2(sum(pr.map((r) => r.hours)))
      const laborCost = n2(sum(pr.map((r) => r.hours * (rate.get(r.employeeId) ?? 0))))
      const prog = p.progress ?? 0
      const forecastCost = prog >= 5 ? n2(actualCost / (prog / 100)) : actualCost
      const profit = n2(p.contractAmount - actualCost)
      const remain = dayjs(p.endDate).startOf('day').diff(today.startOf('day'), 'day')
      const overdueTask = tasks.filter((t) => t.projectId === p.id && t.status !== 'done' && isOverdue(t.dueDate)).length
      const budget = p.budgetCost ?? 0
      const overBudget = budget > 0 && actualCost / budget > 0.9
      const delayed = remain < 0 && p.status !== 'completed'
      const health = p.status === 'completed' ? '已完成' : overBudget && delayed ? '严重风险' : overBudget || delayed || overdueTask > 3 ? '风险' : prog < 30 ? '关注' : '正常'

      return {
        id: p.id,
        name: p.name,
        code: p.code,
        status: p.status,
        managerId: p.ownerId,
        managerName: name.get(p.ownerId) ?? '—',
        customer: p.customer,
        contractAmount: p.contractAmount,
        budgetCost: budget,
        actualCost,
        forecastCost,
        profit,
        margin: p.contractAmount ? n2((profit / p.contractAmount) * 100) : 0,
        progress: prog,
        hours,
        laborCost,
        remainDays: remain,
        health,
      }
    })
    .sort((a, b) => b.profit - a.profit)
}

/* ============================ 按时间 ============================ */

export interface TimeRow {
  key: string
  hours: number
  laborCost: number
  cost: number
  income: number
  reports: number
}

export async function byTime(grain: TimeGrain = 'month', scope?: CompanyScope): Promise<TimeRow[]> {
  const { reports, emps, costs, payments } = await loadScope(scope)
  const rate = new Map(emps.map((e) => [e.id, e.hourRate]))
  const map = new Map<string, TimeRow>()

  const touch = (key: string) => {
    if (!map.has(key)) map.set(key, { key, hours: 0, laborCost: 0, cost: 0, income: 0, reports: 0 })
    return map.get(key)!
  }
  reports.forEach((r) => {
    const row = touch(grainKey(r.date, grain))
    row.hours += r.hours || 0
    row.laborCost += (r.hours || 0) * (rate.get(r.employeeId) ?? 0)
    row.reports += 1
  })
  costs.forEach((c) => (touch(grainKey(c.date, grain)).cost += c.amount))
  payments.forEach((p) => {
    if (p.received > 0) touch(grainKey(p.receivedAt || p.planDate, grain)).income += p.received
  })

  return [...map.values()]
    .map((r) => ({ ...r, hours: n2(r.hours), laborCost: n2(r.laborCost), cost: n2(r.cost), income: n2(r.income) }))
    .sort((a, b) => cmpText(a.key, b.key))
}

/* ============================ 按人员 ============================ */

export interface EmployeeRow {
  id: string
  name: string
  department: string
  position: string
  hours: number
  laborCost: number
  reportCount: number
  projectCount: number
  projectNames: string[]
}

export async function byEmployee(scope?: CompanyScope): Promise<EmployeeRow[]> {
  const { emps, reports, projects } = await loadScope(scope)
  const pname = new Map(projects.map((p) => [p.id, p.name]))
  const rate = new Map(emps.map((e) => [e.id, e.hourRate]))

  return emps
    .map((e) => {
      const own = reports.filter((r) => r.employeeId === e.id)
      const hours = n2(sum(own.map((r) => r.hours)))
      const pids = [...new Set(own.map((r) => r.projectId))]
      return {
        id: e.id,
        name: e.name,
        department: e.department,
        position: e.position,
        hours,
        laborCost: n2(sum(own.map((r) => r.hours * (rate.get(e.id) ?? 0)))),
        reportCount: own.length,
        projectCount: pids.length,
        projectNames: pids.map((id) => pname.get(id) ?? '—'),
      }
    })
    .sort((a, b) => b.hours - a.hours)
}

/* ============================ 按项目经理 ============================ */

export interface ManagerRow {
  id: string
  name: string
  projectCount: number
  delayedCount: number
  contractAmount: number
  actualCost: number
  profit: number
  margin: number
  avgProgress: number
  hours: number
}

export async function byManager(scope?: CompanyScope): Promise<ManagerRow[]> {
  const { projects, costs, reports, emps } = await loadScope(scope)
  const name = new Map(emps.map((e) => [e.id, e.name]))
  const groups = new Map<string, typeof projects>()
  projects.forEach((p) => {
    const list = groups.get(p.ownerId) ?? []
    list.push(p)
    groups.set(p.ownerId, list)
  })

  return [...groups.entries()]
    .map(([id, list]) => {
      const ids = new Set(list.map((p) => p.id))
      const contractAmount = n2(sum(list.map((p) => p.contractAmount)))
      const actualCost = n2(sum(costs.filter((c) => ids.has(c.projectId)).map((c) => c.amount)))
      const profit = n2(contractAmount - actualCost)
      return {
        id,
        name: name.get(id) ?? '未指派',
        projectCount: list.length,
        delayedCount: list.filter((p) => p.status !== 'completed' && isOverdue(p.endDate)).length,
        contractAmount,
        actualCost,
        profit,
        margin: contractAmount ? n2((profit / contractAmount) * 100) : 0,
        avgProgress: n2(sum(list.map((p) => p.progress ?? 0)) / (list.length || 1)),
        hours: n2(sum(reports.filter((r) => ids.has(r.projectId)).map((r) => r.hours))),
      }
    })
    .sort((a, b) => b.profit - a.profit)
}

/* ============================ 按客户 ============================ */

export interface CustomerRow {
  key: string
  name: string
  projectCount: number
  contractAmount: number
  received: number
  outstanding: number
  statusBreakdown: Record<string, number>
}

export async function byCustomer(scope?: CompanyScope): Promise<CustomerRow[]> {
  const { projects, payments, customers } = await loadScope(scope)
  const cname = new Map(customers.map((c) => [c.id, c.name]))
  const groups = new Map<string, typeof projects>()
  projects.forEach((p) => {
    const key = p.customerId ?? `text:${p.customer}`
    const list = groups.get(key) ?? []
    list.push(p)
    groups.set(key, list)
  })

  return [...groups.entries()]
    .map(([key, list]) => {
      const ids = new Set(list.map((p) => p.id))
      const own = payments.filter((p) => ids.has(p.projectId))
      const breakdown: Record<string, number> = {}
      list.forEach((p) => (breakdown[p.status] = (breakdown[p.status] ?? 0) + 1))
      return {
        key,
        name: key.startsWith('text:') ? key.slice(5) : (cname.get(key) ?? '—'),
        projectCount: list.length,
        contractAmount: n2(sum(list.map((p) => p.contractAmount))),
        received: n2(sum(own.map((p) => p.received))),
        outstanding: n2(sum(own.map((p) => p.amount - p.received))),
        statusBreakdown: breakdown,
      }
    })
    .sort((a, b) => b.contractAmount - a.contractAmount)
}

/* ============================ 按供应商 ============================ */

export interface SupplierRow {
  id: string
  name: string
  orderCount: number
  orderAmount: number
  receivedAmount: number
  projectCount: number
  projectNames: string[]
}

export async function bySupplier(scope?: CompanyScope): Promise<SupplierRow[]> {
  const { orders, orderItems, contacts, projects } = await loadScope(scope)
  const cname = new Map(contacts.map((c) => [c.id, c.name]))
  const pname = new Map(projects.map((p) => [p.id, p.name]))
  const groups = new Map<string, typeof orders>()
  orders.forEach((o) => {
    const key = o.supplierId ?? `text:${o.supplierName}`
    const list = groups.get(key) ?? []
    list.push(o)
    groups.set(key, list)
  })

  return [...groups.entries()]
    .map(([key, list]) => {
      const ids = new Set(list.map((o) => o.id))
      const own = orderItems.filter((i) => ids.has(i.orderId))
      const pids = [...new Set(list.map((o) => o.projectId))]
      return {
        id: key,
        name: key.startsWith('text:') ? key.slice(5) : (cname.get(key) ?? '—'),
        orderCount: list.length,
        orderAmount: n2(sum(own.map((i) => i.quantity * i.unitPrice))),
        receivedAmount: n2(sum(own.map((i) => i.receivedQty * i.unitPrice))),
        projectCount: pids.length,
        projectNames: pids.map((id) => pname.get(id) ?? '—'),
      }
    })
    .sort((a, b) => b.orderAmount - a.orderAmount)
}
