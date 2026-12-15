/**
 * 员工权限配置（方案 2 扩展）：管理员为每个员工账号指定可查看/可编辑的模块。
 *
 * - 权限格式为 { view: string[], edit: string[] }，edit 必须是 view 的子集。
 * - 未知模块一律剔除，settings 不参与员工授权。
 * - 未配置（null）时回退到方案 2 默认：全部可查看，仅 task/report/photo 可编辑。
 */

export interface WorkerAccess {
  view: string[]
  edit: string[]
}

export const WORKER_MODULES = [
  'dashboard',
  'project',
  'survey',
  'delay',
  'task',
  'report',
  'employee',
  'material',
  'device',
  'tool',
  'contact',
  'customer',
  'contract',
  'purchase',
  'issue',
  'change',
  'photo',
  'document',
  'acceptance',
  'aftersale',
  'cost',
  'settlement',
  'analytics',
  'reportsCenter',
  'risk',
  'todo',
] as const

export type WorkerModule = (typeof WORKER_MODULES)[number]

export function defaultWorkerAccess(): WorkerAccess {
  return { view: WORKER_MODULES.filter(m=>m!=='settlement'), edit: ['task', 'report', 'photo'] }
}

function cleanModules(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const valid = new Set<string>(WORKER_MODULES)
  return [...new Set(values.map((value) => String(value)).filter((module) => valid.has(module)))]
}

export function normalizeWorkerAccess(input: unknown): WorkerAccess | null {
  if (!input || typeof input !== 'object') return null
  const object = input as Record<string, unknown>
  if (!Array.isArray(object.view) || !Array.isArray(object.edit)) return null
  const view = cleanModules(object.view)
  const edit = cleanModules(object.edit).filter((module) => view.includes(module))
  return { view, edit }
}

export function workerAccessFor(permissions: unknown, module: string): 'none' | 'view' | 'edit' {
  const access = normalizeWorkerAccess(permissions) ?? defaultWorkerAccess()
  if (access.edit.includes(module)) return 'edit'
  if (access.view.includes(module)) return 'view'
  return 'none'
}

/** 通用资源名 → 前端权限模块。settings/audit 对员工一律拒绝。 */
export const RESOURCE_MODULE: Record<string, string> = {
  settings: 'settings',
  templates: 'project',
  contacts: 'contact',
  employees: 'employee',
  customers: 'customer',
  projects: 'project',
  tasks: 'task',
  surveys: 'survey',
  delays: 'delay',
  contracts: 'contract',
  orders: 'purchase',
  'order-items': 'purchase',
  'bom-items': 'material',
  issues: 'issue',
  changes: 'change',
  acceptances: 'acceptance',
  tickets: 'aftersale',
  costs: 'cost',
  'progress-logs': 'project',
  risks: 'risk',
  materials: 'material',
  'stock-tx': 'material',
  'stock-docs': 'material',
  devices: 'device',
  tools: 'tool',
  reports: 'report',
  'work-qty': 'report',
  'work-records': 'report',
  settlements: 'settlement',
  'supplier-payments': 'purchase',
  payments: 'contract',
  photos: 'photo',
  checkins: 'report',
  subcontractors: 'settlement',
  'labor-entries': 'settlement',
  docs: 'document',
  'tool-loans': 'tool',
  blobs: 'photo',
  'audit-logs': 'settings',
}

export function aggregateModule(pathname: string): string | null {
  const modules: Record<string, string> = {
    '/api/v1/aggregates/dashboard': 'dashboard',
    '/api/v1/aggregates/reports-center': 'reportsCenter',
    '/api/v1/aggregates/charts': 'analytics',
    '/api/v1/aggregates/monthly': 'reportsCenter',
    '/api/v1/aggregates/todos': 'todo',
    '/api/v1/aggregates/alerts': 'dashboard',
    '/api/v1/aggregates/costs/evm': 'cost',
    '/api/v1/aggregates/project-metrics': 'project',
  }
  return modules[pathname] ?? null
}

/** 把请求路径解析为员工权限模块；无法解析返回 null（按拒绝处理）。 */
export function resolveWorkerModule(pathname: string): string | null {
  if (pathname.startsWith('/api/v1/aggregates/')) return aggregateModule(pathname)
  if (pathname.startsWith('/api/v1/blobs')) return 'photo'
  const parts = pathname.split('/').filter(Boolean)
  if (parts[0] !== 'api' || parts[1] !== 'v1') return null
  return RESOURCE_MODULE[parts[2] ?? ''] ?? null
}
