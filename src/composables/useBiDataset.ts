import { computed, ref } from 'vue'
import { db } from '@/database'
import { useBiFilterStore } from '@/stores/biFilter'
import type { BiFilterState } from '@/stores/biFilter'
import type { DailyReport, Device, Employee, Issue, Material, Payment, Project, ProjectCost, Task } from '@/models'

/** 是否存在项目维度筛选（项目 / 客户 / 状态任一） */
export function hasProjectDim(filter: BiFilterState): boolean {
  return filter.projectIds.length > 0 || filter.customerIds.length > 0 || filter.statuses.length > 0
}

export async function filterProjects(filter: BiFilterState): Promise<Project[]> {
  let list = (await db.projects.toArray()).filter((p) => !p.deletedAt)
  if (filter.projectIds.length) list = list.filter((p) => filter.projectIds.includes(p.id))
  if (filter.customerIds.length) {
    // 匹配实体客户 id，或历史数据里的客户名称
    const customers = await db.customers.toArray()
    const nameSet = new Set(
      customers.filter((c) => filter.customerIds.includes(c.id)).map((c) => c.name),
    )
    list = list.filter((p) => (p.customerId && filter.customerIds.includes(p.customerId)) || nameSet.has(p.customer))
  }
  if (filter.statuses.length) list = list.filter((p) => filter.statuses.includes(p.status))
  return list
}

/**
 * 有效项目 id 集（级联核心）：
 * - 返回 null 表示「无项目维度约束」，子表按全量读取
 * - 有约束时返回收敛后的项目 id 列表（可能为空数组 = 全部收敛为 0）
 */
export async function effectiveProjectIds(filter: BiFilterState): Promise<string[] | null> {
  if (!hasProjectDim(filter)) return null
  const projects = await filterProjects(filter)
  return projects.map((p) => p.id)
}

/** 按有效项目集取子表：null = 全量；否则走 projectId 索引快路径 */
async function byProjectScope<T>(table: {
  toArray(): Promise<T[]>
  where(field: 'projectId'): { anyOf(ids: string[]): { toArray(): Promise<T[]> } }
}, ids: string[] | null): Promise<T[]> {
  return ids === null ? table.toArray() : table.where('projectId').anyOf(ids).toArray()
}

function inDateRange(date: string, filter: BiFilterState): boolean {
  if (filter.dateStart && date < filter.dateStart) return false
  if (filter.dateEnd && date > filter.dateEnd) return false
  return true
}

export async function filterReports(filter: BiFilterState, ids?: string[] | null): Promise<DailyReport[]> {
  const scope = ids === undefined ? await effectiveProjectIds(filter) : ids
  let list = await byProjectScope<DailyReport>(db.reports, scope)
  if (filter.employeeIds.length) list = list.filter((r) => filter.employeeIds.includes(r.employeeId))
  if (filter.dateStart || filter.dateEnd) list = list.filter((r) => inDateRange(r.date, filter))
  return list
}

export async function filterEmployees(filter: BiFilterState, ids?: string[] | null): Promise<Employee[]> {
  let list = await db.employees.toArray()
  if (filter.employeeIds.length) list = list.filter((e) => filter.employeeIds.includes(e.id))
  const scope = ids === undefined ? await effectiveProjectIds(filter) : ids
  if (scope !== null) list = list.filter((e) => e.projectIds.some((p) => scope.includes(p)))
  return list
}

export async function filterCosts(filter: BiFilterState, ids?: string[] | null): Promise<ProjectCost[]> {
  const scope = ids === undefined ? await effectiveProjectIds(filter) : ids
  let list = await byProjectScope<ProjectCost>(db.costs, scope)
  if (filter.dateStart || filter.dateEnd) list = list.filter((c) => inDateRange(c.date, filter))
  return list
}

export async function filterTasks(filter: BiFilterState, ids?: string[] | null): Promise<Task[]> {
  const scope = ids === undefined ? await effectiveProjectIds(filter) : ids
  let list = await byProjectScope<Task>(db.tasks, scope)
  if (filter.employeeIds.length) list = list.filter((t) => filter.employeeIds.includes(t.ownerId))
  return list
}

export async function filterIssues(filter: BiFilterState, ids?: string[] | null): Promise<Issue[]> {
  const scope = ids === undefined ? await effectiveProjectIds(filter) : ids
  return byProjectScope<Issue>(db.issues, scope)
}

export async function filterDevices(filter: BiFilterState, ids?: string[] | null): Promise<Device[]> {
  const scope = ids === undefined ? await effectiveProjectIds(filter) : ids
  return byProjectScope<Device>(db.devices, scope)
}

/** 回款记录：有项目约束时按归属项目收敛，保证总览卡回款口径与筛选一致 */
export async function filterPayments(filter: BiFilterState, ids?: string[] | null): Promise<Payment[]> {
  const scope = ids === undefined ? await effectiveProjectIds(filter) : ids
  return byProjectScope<Payment>(db.payments, scope)
}

/** 物资库存：有项目约束时按归属项目收敛（无归属的公共库存也收敛掉） */
export async function filterMaterials(filter: BiFilterState, ids?: string[] | null): Promise<Material[]> {
  const scope = ids === undefined ? await effectiveProjectIds(filter) : ids
  if (scope === null) return db.materials.toArray()
  return db.materials.where('projectId').anyOf(scope).toArray()
}

export interface BiDataset {
  projects: Project[]
  employees: Employee[]
  reports: DailyReport[]
  costs: ProjectCost[]
  tasks: Task[]
  issues: Issue[]
  devices: Device[]
  materials: Material[]
  payments: Payment[]
}

export async function loadBiDataset(filter: BiFilterState): Promise<BiDataset> {
  const projects = await filterProjects(filter)
  const ids = hasProjectDim(filter) ? projects.map((p) => p.id) : null
  const [employees, reports, costs, tasks, issues, devices, materials, payments] = await Promise.all([
    filterEmployees(filter, ids),
    filterReports(filter, ids),
    filterCosts(filter, ids),
    filterTasks(filter, ids),
    filterIssues(filter, ids),
    filterDevices(filter, ids),
    filterMaterials(filter, ids),
    filterPayments(filter, ids),
  ])
  return { projects, employees, reports, costs, tasks, issues, devices, materials, payments }
}

const EMPTY: BiDataset = {
  projects: [], employees: [], reports: [], costs: [], tasks: [], issues: [], devices: [], materials: [], payments: [],
}

export function useBiDataset() {
  const bi = useBiFilterStore()
  const data = ref<BiDataset>(EMPTY)
  const loading = ref(false)

  async function load(): Promise<BiDataset> {
    loading.value = true
    data.value = await loadBiDataset(bi.filter)
    loading.value = false
    return data.value
  }

  return {
    data,
    loading,
    load,
    projects: computed(() => data.value.projects),
    employees: computed(() => data.value.employees),
    reports: computed(() => data.value.reports),
    costs: computed(() => data.value.costs),
    tasks: computed(() => data.value.tasks),
    issues: computed(() => data.value.issues),
    devices: computed(() => data.value.devices),
    materials: computed(() => data.value.materials),
    payments: computed(() => data.value.payments),
    filter: computed(() => bi.filter),
  }
}

