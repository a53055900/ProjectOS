import type { Option } from './index'

/**
 * 客户端 RBAC 权限模型（纯前端，零服务端依赖）
 *
 * 设计要点：
 * - 角色按弱电集成团队实际分工定义，不搞花哨层级
 * - 权限点只分「模块 × 访问级别（none/view/edit）」，避免上百个碎权限无法维护
 * - 唯一真理源：ROLE_MATRIX。菜单、路由守卫、按钮门控全部派生自它
 * - 本层只管「能不能看/能不能改」，不管数据过滤（数据范围是后续 D1 服务端的事）
 */

/** 角色 */
export type Role = 'owner' | 'manager' | 'worker' | 'finance' | 'viewer'

/** 权限模块（与路由 / 菜单一一对应） */
export type PermModule =
  | 'dashboard'
  | 'project'
  | 'survey'
  | 'delay'
  | 'task'
  | 'report'
  | 'employee'
  | 'material'
  | 'device'
  | 'tool'
  | 'contact'
  | 'customer'
  | 'contract'
  | 'purchase'
  | 'issue'
  | 'change'
  | 'photo'
  | 'document'
  | 'acceptance'
  | 'aftersale'
  | 'cost'
  | 'settlement'
  | 'analytics'
  | 'reportsCenter'
  | 'risk'
  | 'todo'
  | 'ops'
  | 'settings'

/** 访问级别 */
export type Access = 'none' | 'view' | 'edit'

export type RoleMatrix = Record<PermModule, Access>

/** 模块中文名（用于拒绝提示 / 设置页展示） */
export const MODULE_LABEL: Record<PermModule, string> = {
  dashboard: '工作台',
  project: '项目管理',
  survey: '现场勘察',
  delay: '延期管理',
  task: '施工任务',
  report: '员工日报',
  employee: '人员管理',
  material: '物资管理',
  device: '设备管理',
  tool: '工具管理',
  contact: '联系人',
  customer: '客户管理',
  contract: '合同回款',
  purchase: '采购管理',
  issue: '问题中心',
  change: '项目变更',
  photo: '项目照片',
  document: '项目资料',
  acceptance: '验收管理',
  aftersale: '售后管理',
  cost: '项目成本',
  settlement: '结算台账',
  analytics: '图表分析',
  reportsCenter: '报表中心',
  risk: '风险中心',
  todo: '待办中心',
  ops: '运维中心',
  settings: '系统设置',
}

/** 角色选项（切换器 / 设置页共用） */
export const ROLE_OPTIONS: Option<Role>[] = [
  { value: 'owner', label: '老板', tone: 'accent' },
  { value: 'manager', label: '项目经理', tone: 'violet' },
  { value: 'worker', label: '施工员', tone: 'teal' },
  { value: 'finance', label: '财务', tone: 'ok' },
  { value: 'viewer', label: '只读', tone: 'idle' },
]

/** 只读角色的基准矩阵：除系统设置外全部可看 */
const VIEW_ONLY: RoleMatrix = {
  dashboard: 'view',
  project: 'view',
  survey: 'view',
  delay: 'view',
  task: 'view',
  report: 'view',
  employee: 'view',
  material: 'view',
  device: 'view',
  tool: 'view',
  contact: 'view',
  customer: 'view',
  contract: 'view',
  purchase: 'view',
  issue: 'view',
  change: 'view',
  photo: 'view',
  document: 'view',
  acceptance: 'view',
  aftersale: 'view',
  cost: 'view',
  settlement: 'view',
  analytics: 'view',
  reportsCenter: 'view',
  risk: 'view',
  todo: 'view',
  ops: 'view',
  settings: 'none',
}

const ALL_EDIT: RoleMatrix = Object.fromEntries(
  (Object.keys(VIEW_ONLY) as PermModule[]).map((k) => [k, 'edit']),
) as RoleMatrix

/**
 * 权限矩阵 —— 唯一真理源。
 * owner   老板：全权
 * manager 项目经理：项目/施工/资源/质量全权；客户、合同、成本只读；系统设置不可见
 * worker  施工员：查看全部项目数据，只能改自己的日报/照片和分配给自己的任务进度
 * finance 财务：客户/合同/采购/成本/报表可改；施工执行类只读，不做施工数据
 * viewer  只读：除系统设置外全部只读
 */
export const ROLE_MATRIX: Record<Role, RoleMatrix> = {
  owner: { ...ALL_EDIT, settings: 'edit' },
  manager: {
    ...VIEW_ONLY,
    project: 'edit',
    survey: 'edit',
    delay: 'edit',
    task: 'edit',
    report: 'edit',
    employee: 'edit',
    material: 'edit',
    device: 'edit',
    tool: 'edit',
    contact: 'edit',
    customer: 'view',
    contract: 'view',
    purchase: 'edit',
    issue: 'edit',
    change: 'edit',
    photo: 'edit',
    document: 'edit',
    acceptance: 'edit',
    aftersale: 'edit',
    cost: 'view',
    settlement: 'edit',
    risk: 'edit',
    todo: 'edit',
    ops: 'edit',
    settings: 'none',
  },
  worker: {
    ...VIEW_ONLY,
    task: 'edit',
    report: 'edit',
    photo: 'edit',
    tool: 'view',
    ops: 'view',
  },
  finance: {
    dashboard: 'view',
    project: 'view',
    survey: 'none',
    delay: 'none',
    task: 'view',
    report: 'view',
    employee: 'view',
    material: 'view',
    device: 'view',
    tool: 'none',
    contact: 'view',
    customer: 'edit',
    contract: 'edit',
    purchase: 'edit',
    issue: 'none',
    change: 'view',
    photo: 'none',
    document: 'view',
    acceptance: 'view',
    aftersale: 'none',
    cost: 'edit',
    settlement: 'edit',
    analytics: 'view',
    reportsCenter: 'edit',
    risk: 'none',
    todo: 'edit',
    ops: 'view',
    settings: 'none',
  },
  viewer: { ...VIEW_ONLY },
}

/**
 * 归一化角色：非法/缺失值一律回退为 owner。
 * 关键作用：避免脏数据（如旧库写入的未知角色）导致所有模块被拒 → 守卫无限重定向。
 */
export function normalizeRole(r: unknown): Role {
  return typeof r === 'string' && Object.prototype.hasOwnProperty.call(ROLE_MATRIX, r) ? (r as Role) : 'owner'
}

/** 取某角色在某模块的访问级别 */
export function accessOf(role: Role, module: PermModule): Access {
  return ROLE_MATRIX[role]?.[module] ?? 'none'
}

/** 能否看见该模块（菜单显隐 / 路由放行） */
export function canView(role: Role, module: PermModule): boolean {
  return accessOf(role, module) !== 'none'
}

/** 能否编辑该模块（新增 / 修改 / 删除 / 导出） */
export function canEdit(role: Role, module: PermModule): boolean {
  return accessOf(role, module) === 'edit'
}

/** 角色中文名 */
export function roleLabel(role: Role | undefined): string {
  return ROLE_OPTIONS.find((o) => o.value === role)?.label ?? '未知角色'
}

/** 角色 → 可见模块列表（供菜单过滤） */
export function visibleModules(role: Role): PermModule[] {
  return (Object.keys(ROLE_MATRIX[role] ?? {}) as PermModule[]).filter((m) => canView(role, m))
}

/**
 * 动作级权限：模块级「可编辑」还不够细，有些动作风险高、影响别人，
 * 必须在模块可编辑的基础上再收一层。没列出的动作按模块权限放行。
 */
/* ---------------------------------------------------------------
 * 七动作（95+ 方案 07 / A2）：模块内部的细粒度动作
 * 旧配置只有 view/edit —— edit 等价于「全部动作」，新配置才逐项收窄。
 * ------------------------------------------------------------- */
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

export interface WorkerActions {
  [module: string]: BizAction[]
}

/**
 * 纯函数：某个模块上能不能做某个动作。
 * - 没有编辑权 → 一律不行；
 * - 有编辑权但该模块没配动作清单 → 行（旧配置等于全动作）；
 * - 配了清单 → 只看清单。
 */
export function bizActionAllowed(
  permissions: { view: string[]; edit: string[]; actions?: Record<string, string[]> } | null | undefined,
  module: PermModule,
  action: BizAction,
): boolean {
  if (!permissions) return false
  if (!permissions.edit.includes(module)) return false
  const configured = permissions.actions?.[module]
  if (!configured || !configured.length) return true
  return configured.includes(action)
}

export type PermAction = 'project.archive' | 'project.restore' | 'project.delete' | 'contract.receive'

export const ACTION_ROLES: Record<PermAction, Role[]> = {
  // 归档/取消归档：老板 + 项目经理（项目自己的事）
  'project.archive': ['owner', 'manager'],
  // 回收站恢复与彻底删除：只给老板，避免误删/误恢复
  'project.restore': ['owner'],
  'project.delete': ['owner'],
  // 登记到账：老板 + 财务，项目经理只读合同
  'contract.receive': ['owner', 'finance'],
}

/** 纯函数：某个角色能否做某个动作（视图层与单测共用，不依赖 store） */
export function canAction(role: Role, action: PermAction): boolean {
  return (ACTION_ROLES[action] ?? []).includes(role)
}

export const ACTION_LABEL: Record<PermAction, string> = {
  'project.archive': '归档项目',
  'project.restore': '恢复项目',
  'project.delete': '删除项目',
  'contract.receive': '登记回款',
}
