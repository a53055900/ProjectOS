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
  /**
   * 动作级权限（95+ 方案 07 / A2）：
   * module → 允许的业务动作。没配过的模块沿用旧语义（edit = 全部动作），
   * 只有管理员显式勾过动作才收窄，保证老配置零回归。
   */
  actions?: Record<string, BizAction[]>
}

/** 七个业务动作 +「解除归档」单独授权 */
export const BIZ_ACTIONS = ['create', 'update', 'void', 'print', 'export', 'delete', 'archive', 'unarchive'] as const
export type BizAction = (typeof BIZ_ACTIONS)[number]

export const BIZ_ACTION_LABEL: Record<BizAction, string> = {
  create: '新增',
  update: '修改',
  void: '作废',
  print: '打印',
  export: '导出',
  delete: '删除',
  archive: '归档',
  unarchive: '解除归档',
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

function cleanActions(input: unknown, view: string[], edit: string[]): Record<string, BizAction[]> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  const valid = new Set<string>(BIZ_ACTIONS)
  const out: Record<string, BizAction[]> = {}
  for (const [module, value] of Object.entries(input as Record<string, unknown>)) {
    // 只有「可编辑且可查看」的模块，动作配置才有意义
    if (!view.includes(module) || !edit.includes(module)) continue
    if (!Array.isArray(value)) continue
    const actions = [...new Set(value.map((v) => String(v)).filter((v) => valid.has(v))) ] as BizAction[]
    out[module] = actions
  }
  return Object.keys(out).length ? out : undefined
}

export function normalizeWorkerAccess(input: unknown): WorkerAccess | null {
  if (!input || typeof input !== 'object') return null
  const object = input as Record<string, unknown>
  if (!Array.isArray(object.view) || !Array.isArray(object.edit)) return null
  const view = cleanModules(object.view)
  const edit = cleanModules(object.edit).filter((module) => view.includes(module))
  const actions = cleanActions(object.actions, view, edit)
  return actions ? { view, edit, actions } : { view, edit }
}

export function workerAccessFor(permissions: unknown, module: string): 'none' | 'view' | 'edit' {
  const access = normalizeWorkerAccess(permissions) ?? defaultWorkerAccess()
  if (access.edit.includes(module)) return 'edit'
  if (access.view.includes(module)) return 'view'
  return 'none'
}

/**
 * 某个模块上是否允许做某个动作。
 * - 没有编辑权 → 任何写动作都不允许；
 * - 有编辑权但没配动作清单 → 允许（旧配置等价于全动作）；
 * - 配了清单 → 只放行清单内的动作。
 */
export function workerActionAllowed(permissions: unknown, module: string, action: BizAction): boolean {
  const access = normalizeWorkerAccess(permissions) ?? defaultWorkerAccess()
  if (!access.edit.includes(module)) return false
  const configured = access.actions?.[module]
  if (!configured) return true
  return configured.includes(action)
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
