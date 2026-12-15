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
  ShoppingCart,
  Users,
  Wallet,
  Wrench,
  Boxes,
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
      { label: '报表中心', to: '/reports-center', icon: BarChart3, perm: 'reportsCenter' },
      { label: '图表分析', to: '/analytics', icon: BarChart3, perm: 'analytics' },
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
      { label: '签到打卡', to: '/checkin', icon: MapPin, perm: 'report' },
    ],
  },
  {
    title: '资源与交付',
    icon: Package,
    items: [
      { label: '库存中心', to: '/inventory', icon: Boxes, perm: 'material' },
      { label: '库存管理', to: '/materials', icon: Package, perm: 'material' },
      { label: '设备管理', to: '/devices', icon: Cpu, perm: 'device' },
      { label: '工具管理', to: '/tools', icon: Wrench, perm: 'tool' },
      { label: '项目照片', to: '/photos', icon: ImageIcon, perm: 'photo' },
      { label: '项目资料', to: '/documents', icon: FolderOpen, perm: 'document' },
      { label: '验收管理', to: '/acceptance', icon: ClipboardCheck, perm: 'acceptance' },
      { label: '售后管理', to: '/aftersale', icon: Headset, perm: 'aftersale' },
    ],
  },
  {
    title: '商务经营',
    icon: Wallet,
    items: [
      { label: '客户管理', to: '/customers', icon: Building2, perm: 'customer' },
      { label: '合同回款', to: '/contracts', icon: FileSignature, perm: 'contract' },
      { label: '采购管理', to: '/purchases', icon: ShoppingCart, perm: 'purchase' },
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
