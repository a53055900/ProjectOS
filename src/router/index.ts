import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'
import MainLayout from '@/layouts/MainLayout.vue'
import { useSettingsStore } from '@/stores/settings'
import { canEdit, canView, MODULE_LABEL, normalizeRole, roleLabel, type PermModule } from '@/constants/permissions'
import { getStoredServerSession } from '@/data/serverSession'

/**
 * 使用 hash 模式：纯静态本地文件（file:// 或任意静态目录）下也能直接打开，
 * 完全不依赖服务端路由重写，满足离线运行要求。
 *
 * meta.perm     —— 该页所属权限模块（客户端 RBAC，见 constants/permissions.ts）
 * meta.needEdit —— 需要「编辑」级权限（如新建/编辑项目），否则仅需可查看
 */
const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: MainLayout,
    children: [
      {
        path: '',
        name: 'dashboard',
        component: () => import('@/views/DashboardView.vue'),
        meta: { title: '工作台', perm: 'dashboard' },
      },
      {
        path: 'projects',
        name: 'projects',
        component: () => import('@/views/ProjectsView.vue'),
        meta: { title: '项目管理', perm: 'project' },
      },
      {
        path: 'surveys',
        name: 'surveys',
        component: () => import('@/views/SurveysView.vue'),
        meta: { title: '现场勘察', perm: 'survey' },
      },
      {
        path: 'delays',
        name: 'delays',
        component: () => import('@/views/DelaysView.vue'),
        meta: { title: '延期中心', perm: 'delay' },
      },
      {
        // 必须排在 :id 之前，否则 'new' 会被当成项目 id
        path: 'projects/new',
        name: 'project-new',
        component: () => import('@/views/ProjectEditView.vue'),
        meta: { title: '新建项目', perm: 'project', needEdit: true },
      },
      {
        path: 'projects/:id/edit',
        name: 'project-edit',
        component: () => import('@/views/ProjectEditView.vue'),
        meta: { title: '编辑项目', perm: 'project', needEdit: true },
      },
      {
        path: 'projects/:id',
        name: 'project-detail',
        component: () => import('@/views/ProjectDetailView.vue'),
        meta: { title: '项目详情', perm: 'project' },
      },
      {
        path: 'tasks',
        name: 'tasks',
        component: () => import('@/views/TasksView.vue'),
        meta: { title: '施工任务', perm: 'task' },
      },
      {
        path: 'schedule',
        name: 'schedule',
        component: () => import('@/views/ScheduleView.vue'),
        meta: { title: '进度甘特', perm: 'task' },
      },
      {
        path: 'reports',
        name: 'reports',
        component: () => import('@/views/ReportsView.vue'),
        meta: { title: '员工日报', perm: 'report' },
      },
      {
        path: 'employees',
        name: 'employees',
        component: () => import('@/views/EmployeesView.vue'),
        meta: { title: '人员管理', perm: 'employee' },
      },
      {
        path: 'employees/:id',
        name: 'employee-detail',
        component: () => import('@/views/EmployeeDetailView.vue'),
        meta: { title: '员工档案', perm: 'employee' },
      },
      // 旧入口收敛：物料档案 → 库存中心「物料档案」页签（保留 query 以支持 ?txId= 深链）
      {
        path: 'materials',
        redirect: (to) => ({ path: '/inventory', query: { ...to.query, tab: 'materials' } }),
      },
      {
        path: 'inventory',
        name: 'inventory',
        component: () => import('@/views/InventoryCenterView.vue'),
        meta: { title: '库存中心', perm: 'material' },
      },
      // 旧入口收敛：设备台账 → 库存中心「设备台账」页签（?new=1 仍会直接打开新增表单）
      {
        path: 'devices',
        redirect: (to) => ({ path: '/inventory', query: { ...to.query, tab: 'devices' } }),
      },
      {
        path: 'tools',
        name: 'tools',
        component: () => import('@/views/ToolsView.vue'),
        meta: { title: '工具管理', perm: 'tool' },
      },
      {
        path: 'contacts',
        name: 'contacts',
        component: () => import('@/views/ContactsView.vue'),
        meta: { title: '联系人', perm: 'contact' },
      },
      {
        path: 'issues',
        name: 'issues',
        component: () => import('@/views/IssuesView.vue'),
        meta: { title: '问题中心', perm: 'issue' },
      },
      {
        path: 'changes',
        name: 'changes',
        component: () => import('@/views/ChangesView.vue'),
        meta: { title: '项目变更', perm: 'change' },
      },
      {
        path: 'photos',
        name: 'photos',
        component: () => import('@/views/PhotosView.vue'),
        meta: { title: '项目照片', perm: 'photo' },
      },
      {
        path: 'checkin',
        name: 'checkin',
        component: () => import('@/views/CheckInView.vue'),
        meta: { title: '签到打卡', perm: 'report' },
      },
      {
        path: 'documents',
        name: 'documents',
        component: () => import('@/views/DocumentsView.vue'),
        meta: { title: '项目资料', perm: 'document' },
      },
      {
        path: 'acceptance',
        name: 'acceptance',
        component: () => import('@/views/AcceptanceView.vue'),
        meta: { title: '验收管理', perm: 'acceptance' },
      },
      {
        path: 'aftersale',
        name: 'aftersale',
        component: () => import('@/views/AfterSaleView.vue'),
        meta: { title: '售后管理', perm: 'aftersale' },
      },
      {
        path: 'costs',
        name: 'costs',
        component: () => import('@/views/CostsView.vue'),
        meta: { title: '项目成本', perm: 'cost' },
      },
      {
        path: 'settlement',
        name: 'settlement',
        component: () => import('@/views/SettlementView.vue'),
        meta: { title: '结算台账', perm: 'settlement' },
      },
      {
        path: 'audit',
        name: 'audit',
        component: () => import('@/views/AuditView.vue'),
        meta: { title: '操作留痕', perm: 'settings' },
      },
      {
        path: 'labor',
        name: 'labor',
        component: () => import('@/views/LaborView.vue'),
        meta: { title: '分包用工', perm: 'settlement' },
      },
      // 数据中心：报表中心 + 图表分析合并为一个入口，页内用页签切
      // 不设 meta.perm：两个子页签各自的权限在页面内判定（避免只有其中一个权限的角色被整体拦掉）
      {
        path: 'data-center',
        name: 'data-center',
        component: () => import('@/views/DataCenterView.vue'),
        meta: { title: '数据中心' },
      },
      // 旧入口收敛：图表分析 → 数据中心「图表分析」页签
      {
        path: 'analytics',
        redirect: (to) => ({ path: '/data-center', query: { ...to.query, tab: 'charts' } }),
      },
      // 旧入口收敛：报表中心 → 数据中心「报表导出」页签
      {
        path: 'reports-center',
        redirect: (to) => ({ path: '/data-center', query: { ...to.query, tab: 'reports' } }),
      },
      {
        path: 'quotes',
        name: 'quotes',
        component: () => import('@/views/QuotesView.vue'),
        meta: { title: '报价与计件', perm: 'contract' },
      },
      {
        path: 'contracts',
        name: 'contracts',
        component: () => import('@/views/ContractsView.vue'),
        meta: { title: '合同回款', perm: 'contract' },
      },
      {
        path: 'customers',
        name: 'customers',
        component: () => import('@/views/CustomersView.vue'),
        meta: { title: '客户管理', perm: 'customer' },
      },
      // 旧入口收敛：采购管理 → 库存中心「采购与应付」页签（保留 orderId 等深链参数）
      {
        path: 'purchases',
        redirect: (to) => ({ path: '/inventory', query: { ...to.query, tab: 'purchases' } }),
      },
      {
        path: 'ops/ip',
        name: 'ops-ip',
        component: () => import('@/views/ops/OpsIpView.vue'),
        meta: { title: 'IP 地址台账', perm: 'ops' },
      },
      {
        path: 'ops/vault',
        name: 'ops-vault',
        component: () => import('@/views/ops/OpsVaultView.vue'),
        meta: { title: '密码库', perm: 'ops' },
      },
      {
        path: 'ops/drawings',
        name: 'ops-drawings',
        component: () => import('@/views/ops/OpsDrawingView.vue'),
        meta: { title: '图纸算量', perm: 'ops' },
      },
      {
        path: 'ops/notes',
        name: 'ops-notes',
        component: () => import('@/views/ops/OpsNotesView.vue'),
        meta: { title: '便签', perm: 'ops' },
      },
      {
        path: 'ops/toolbox',
        name: 'ops-toolbox',
        component: () => import('@/views/ops/OpsToolboxView.vue'),
        meta: { title: '运维工具箱', perm: 'ops' },
      },
      {
        path: 'risks',
        name: 'risks',
        component: () => import('@/views/RisksView.vue'),
        meta: { title: '风险中心', perm: 'risk' },
      },
      {
        path: 'todos',
        name: 'todos',
        component: () => import('@/views/TodosView.vue'),
        meta: { title: '待办中心', perm: 'todo' },
      },
      {
        path: 'profile',
        name: 'profile',
        component: () => import('@/views/ProfileView.vue'),
        meta: { title: '个人信息' },
      },
      {
        path: 'settings',
        name: 'settings',
        component: () => import('@/views/SettingsView.vue'),
        meta: { title: '系统设置', perm: 'settings' },
      },
      // 常见手写地址的别名：/dashboard、/settlements 这类口误不再落到 404
      { path: 'dashboard', redirect: '/' },
      { path: 'home', redirect: '/' },
      { path: 'settlements', redirect: '/settlement' },
      { path: 'inventories', redirect: '/inventory' },
      // 未知地址不再静默回首页：给一个能看懂、能回去的 404 页
      {
        path: ':pathMatch(.*)*',
        name: 'not-found',
        component: () => import('@/views/NotFoundView.vue'),
        meta: { title: '页面不存在' },
      },
    ],
  },
  {
    /* 结算书打印页：独立于工作台外壳，白底 A4，便于「打印 → 另存为 PDF」 */
    path: '/print/labor/:subId',
    name: 'labor-statement',
    component: () => import('@/views/print/LaborStatementView.vue'),
    meta: { title: '分包对账单', perm: 'settlement' },
  },
  {
    path: '/print/labor-batch',
    name: 'labor-statements',
    component: () => import('@/views/print/LaborBatchPrintView.vue'),
    meta: { title: '批量对账单', perm: 'settlement' },
  },
  {
    path: '/print/settlement/:projectId',
    name: 'settlement-print',
    component: () => import('@/views/print/SettlementPrintView.vue'),
    meta: { title: '结算书', perm: 'settlement' },
  },
  {
    // 磨砂透镜底部导航的独立演示（4∶3 舞台，不依赖业务数据）
    path: '/lens-demo',
    name: 'lens-demo',
    component: () => import('@/views/LensDemoView.vue'),
    meta: { title: '透镜导航演示' },
  },
]

export const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

/**
 * 全局权限守卫：无权限直接退回工作台，并带上被拒模块标识供 UI 提示。
 * 角色读取自持久化设置（bootstrap 已在挂载前水合），缺省视为 owner。
 */
router.beforeEach((to) => {
  const perm = to.meta.perm as PermModule | undefined
  if (!perm) return true

  const serverSession = getStoredServerSession()
  const role = serverSession?.role === 'worker'
    ? 'worker'
    : serverSession?.role === 'admin'
      ? 'owner'
      : normalizeRole(useSettingsStore().settings.currentRole)
  const allowed = to.meta.needEdit === true ? canEdit(role, perm) : canView(role, perm)
  if (allowed) return true

  console.warn(`[rbac] ${roleLabel(role)} 无权访问「${MODULE_LABEL[perm]}」，已退回工作台`)
  return { path: '/', query: { denied: perm } }
})
