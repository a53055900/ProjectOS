import { FileText,
  AlertTriangle,
  BarChart3,
  Bell,
  Binoculars,
  CalendarClock,
  Building2,
  ClipboardCheck,
  ClipboardList,
  FileSignature,
  HardHat,
  FolderKanban,
  FolderOpen,
  GitBranch,
  Headset,
  History,
  Image as ImageIcon,
  LayoutDashboard,
  ListChecks,
  MapPin,
  Package,
  Phone,
  Receipt,
  Settings,
  ShieldAlert,
  Users,
  Wallet,
  Wrench,
  Boxes,
  Network,
  KeyRound,
  Ruler,
  StickyNote,
  Calculator,
  type LucideIcon,
} from '@lucide/vue'
import type { PermModule } from '@/constants/permissions'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
  badgeKey?: 'todos'
  perm?: PermModule
}

export interface NavGroup {
  title: string
  /** 分组图标：折叠态与分组头都用它，避免菜单一多就变成纯文字墙 */
  icon: LucideIcon
  items: NavItem[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: '概览',
    icon: LayoutDashboard,
    items: [
      { label: '工作台', to: '/', icon: LayoutDashboard, perm: 'dashboard' },
      { label: '待办中心', to: '/todos', icon: Bell, badgeKey: 'todos', perm: 'todo' },
      // 报表中心 + 图表分析合并：同一件事（看数）不再占两个入口，页内用页签切
      { label: '数据中心', to: '/data-center', icon: BarChart3, perm: 'reportsCenter' },
    ],
  },
  {
    title: '项目执行',
    icon: FolderKanban,
    items: [
      { label: '项目管理', to: '/projects', icon: FolderKanban, perm: 'project' },
      { label: '现场勘察', to: '/surveys', icon: Binoculars, perm: 'survey' },
      { label: '施工任务', to: '/tasks', icon: ListChecks, perm: 'task' },
      { label: '进度甘特', to: '/schedule', icon: CalendarClock, perm: 'task' },
      { label: '员工日报', to: '/reports', icon: ClipboardList, perm: 'report' },
    ],
  },
  {
    title: '资源与交付',
    icon: Package,
    items: [
      // 物料档案 / 设备台账 / 采购应付已并入库存中心页签，不再单独占菜单
      { label: '库存中心', to: '/inventory', icon: Boxes, perm: 'material' },
      { label: '工具管理', to: '/tools', icon: Wrench, perm: 'tool' },
      { label: '项目照片', to: '/photos', icon: ImageIcon, perm: 'photo' },
      { label: '项目资料', to: '/documents', icon: FolderOpen, perm: 'document' },
      { label: '验收管理', to: '/acceptance', icon: ClipboardCheck, perm: 'acceptance' },
      { label: '售后管理', to: '/aftersale', icon: Headset, perm: 'aftersale' },
    ],
  },
  {
    title: '运维中心',
    icon: Network,
    items: [
      { label: 'IP 地址台账', to: '/ops/ip', icon: Network, perm: 'ops' },
      { label: '密码库', to: '/ops/vault', icon: KeyRound, perm: 'ops' },
      { label: '图纸算量', to: '/ops/drawings', icon: Ruler, perm: 'ops' },
      { label: '便签', to: '/ops/notes', icon: StickyNote, perm: 'ops' },
      { label: '运维工具箱', to: '/ops/toolbox', icon: Calculator, perm: 'ops' },
    ],
  },
  {
    title: '商务经营',
    icon: Wallet,
    items: [
      { label: '客户管理', to: '/customers', icon: Building2, perm: 'customer' },
      { label: '报价与计件', to: '/quotes', icon: FileText, perm: 'contract' },
      { label: '合同回款', to: '/contracts', icon: FileSignature, perm: 'contract' },
      // 采购不再是独立入口：统一走「库存中心 · 采购与应付」页签（/purchases 仍重定向）
      { label: '项目成本', to: '/costs', icon: Wallet, perm: 'cost' },
      { label: '结算台账', to: '/settlement', icon: Receipt, perm: 'settlement' },
      { label: '分包用工', to: '/labor', icon: HardHat, perm: 'settlement' },
    ],
  },
  {
    title: '风险与质量',
    icon: ShieldAlert,
    items: [
      { label: '风险中心', to: '/risks', icon: ShieldAlert, perm: 'risk' },
      { label: '问题中心', to: '/issues', icon: AlertTriangle, perm: 'issue' },
      { label: '项目变更', to: '/changes', icon: GitBranch, perm: 'change' },
      { label: '延期管理', to: '/delays', icon: CalendarClock, perm: 'delay' },
    ],
  },
  {
    title: '组织与协作',
    icon: Users,
    items: [
      { label: '人员管理', to: '/employees', icon: Users, perm: 'employee' },
      // 签到属于「人到岗」的组织动作，放回组织与协作，和日报分开
      { label: '签到打卡', to: '/checkin', icon: MapPin, perm: 'report' },
      { label: '联系人', to: '/contacts', icon: Phone, perm: 'contact' },
      { label: '操作留痕', to: '/audit', icon: History, perm: 'settings' },
    ],
  },
]

export const SETTINGS_ITEM: NavItem = { label: '系统设置', to: '/settings', icon: Settings, perm: 'settings' }

/** 移动端底部导航 */
export const MOBILE_NAV: NavItem[] = [
  { label: '工作台', to: '/', icon: LayoutDashboard, perm: 'dashboard' },
  { label: '项目', to: '/projects', icon: FolderKanban, perm: 'project' },
  { label: '任务', to: '/tasks', icon: ListChecks, perm: 'task' },
  { label: '日报', to: '/reports', icon: ClipboardList, perm: 'report' },
  { label: '待办', to: '/todos', icon: Bell, badgeKey: 'todos', perm: 'todo' },
]

/* ------------------------------------------------------------------
 * 岗位常用（r202）：一个人每天真正要点的就 4–5 个入口。
 * 这里给每个岗位一套默认，用户可在抽屉里自己改（存 localStorage）。
 * 只影响「抽屉/手机」的入口排布，功能与路由一个不少，完整分组仍在下方。
 * ------------------------------------------------------------------ */
export const DUTY_PRESETS: Record<string, string[]> = {
  // 老板 / 管理：看全局、盯钱、查留痕
  owner: ['/', '/projects', '/settlement', '/contracts', '/audit'],
  manager: ['/', '/projects', '/tasks', '/schedule', '/settlement'],
  finance: ['/', '/contracts', '/settlement', '/costs', '/labor'],
  worker: ['/', '/tasks', '/reports', '/checkin', '/photos'],
  viewer: ['/', '/projects', '/schedule', '/reports', '/documents'],
}

/** 按 to 找菜单项（常用区要复用同一套图标与文案） */
export function findNavItem(to: string): NavItem | undefined {
  if (to === SETTINGS_ITEM.to) return SETTINGS_ITEM
  for (const g of NAV_GROUPS) {
    const hit = g.items.find((it) => it.to === to)
    if (hit) return hit
  }
  return undefined
}

/** 全部菜单项（含设置），供「编辑常用」弹窗列出 */
export function allNavItems(): NavItem[] {
  return [...NAV_GROUPS.flatMap((g) => g.items), SETTINGS_ITEM]
}
