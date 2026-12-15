import {
  AlertTriangle,
  BarChart3,
  Bell,
  Binoculars,
  CalendarClock,
  Building2,
  ClipboardCheck,
  ClipboardList,
  Cpu,
  FileSignature,
  FolderKanban,
  FolderOpen,
  GitBranch,
  Headset,
  Image as ImageIcon,
  LayoutDashboard,
  ListChecks,
  Package,
  Phone,
  Settings,
  ShieldAlert,
  ShoppingCart,
  Users,
  Wallet,
  Wrench,
  type LucideIcon,
} from '@lucide/vue'
import type { PermModule } from '@/constants/permissions'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
  /** 用于待办角标 */
  badgeKey?: 'todos'
  /** 权限模块：菜单按当前角色过滤的依据 */
  perm?: PermModule
}

export interface NavGroup {
  title: string
  items: NavItem[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: '项目执行',
    items: [
      { label: '工作台', to: '/', icon: LayoutDashboard, perm: 'dashboard' },
      { label: '项目管理', to: '/projects', icon: FolderKanban, perm: 'project' },
      { label: '现场勘察', to: '/surveys', icon: Binoculars, perm: 'survey' },
      { label: '施工任务', to: '/tasks', icon: ListChecks, perm: 'task' },
      { label: '员工日报', to: '/reports', icon: ClipboardList, perm: 'report' },
    ],
  },
  {
    title: '资源管理',
    items: [
      { label: '人员管理', to: '/employees', icon: Users, perm: 'employee' },
      { label: '库存管理', to: '/materials', icon: Package, perm: 'material' },
      { label: '设备管理', to: '/devices', icon: Cpu, perm: 'device' },
      { label: '工具管理', to: '/tools', icon: Wrench, perm: 'tool' },
      { label: '联系人', to: '/contacts', icon: Phone, perm: 'contact' },
    ],
  },
  {
    title: '商务经营',
    items: [
      { label: '客户管理', to: '/customers', icon: Building2, perm: 'customer' },
      { label: '合同回款', to: '/contracts', icon: FileSignature, perm: 'contract' },
      { label: '采购管理', to: '/purchases', icon: ShoppingCart, perm: 'purchase' },
    ],
  },
  {
    title: '质量交付',
    items: [
      { label: '问题中心', to: '/issues', icon: AlertTriangle, perm: 'issue' },
      { label: '项目变更', to: '/changes', icon: GitBranch, perm: 'change' },
      { label: '延期管理', to: '/delays', icon: CalendarClock, perm: 'delay' },
      { label: '项目照片', to: '/photos', icon: ImageIcon, perm: 'photo' },
      { label: '项目资料', to: '/documents', icon: FolderOpen, perm: 'document' },
      { label: '验收管理', to: '/acceptance', icon: ClipboardCheck, perm: 'acceptance' },
      { label: '售后管理', to: '/aftersale', icon: Headset, perm: 'aftersale' },
    ],
  },
  {
    title: '分析与风险',
    items: [
      { label: '待办中心', to: '/todos', icon: Bell, badgeKey: 'todos', perm: 'todo' },
      { label: '风险中心', to: '/risks', icon: ShieldAlert, perm: 'risk' },
      { label: '报表中心', to: '/reports-center', icon: BarChart3, perm: 'reportsCenter' },
      { label: '图表分析', to: '/analytics', icon: BarChart3, perm: 'analytics' },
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
      { label: '项目成本', to: '/costs', icon: Wallet, perm: 'cost' },
