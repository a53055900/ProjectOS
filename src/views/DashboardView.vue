<script setup lang="ts">
/** 工作台：回答"今天该关注什么"的第一屏 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import ProjectSwitcher from '@/components/common/ProjectSwitcher.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import EChart from '@/components/charts/EChart.vue'
import ReceivablesCard from '@/components/dashboard/ReceivablesCard.vue'
import { useAppStore } from '@/stores/app'
import { usePermission } from '@/composables/usePermission'
import { dashboardService, type DashboardData } from '@/services/dashboardService'
import { projectService } from '@/services/projectService'
import { reportService } from '@/services/reportService'
import { useLookups } from '@/composables/useLookups'
import { useChartTheme } from '@/composables/useChartTheme'
import { useLoad } from '@/composables/useLoad'
import { useDashboardRefresh } from '@/composables/useAutoRefresh'
import { setHideDemo } from '@/utils/demoData'
import { fmtDate, money, relativeDay } from '@/utils'
import { PRIORITY, PROJECT_STATUS, labelOf, type Option } from '@/constants'
import type { DailyReport, ProjectStatus, TodoItem } from '@/models'
import {
  ArrowRight,
  CalendarClock,
  Camera,
  ClipboardCheck,
  ClipboardList,
  Cpu,
  FolderKanban,
  HardHat,
  LayoutDashboard,
  ListChecks,
  PackagePlus,
  TriangleAlert,
  Truck,
  Wrench,
} from '@lucide/vue'

const app = useAppStore()
const router = useRouter()
const { empName, projName } = useLookups()

const data = ref<DashboardData | null>(null)
const todos = ref<TodoItem[]>([])
const recentReports = ref<DailyReport[]>([])

const topProjects = ref<{ id: string; name: string; progress: number; status: ProjectStatus }[]>([])

const { loading, error, retry } = useLoad(async () => {
  const [d, t, r] = await Promise.all([
    dashboardService.overview(),
    dashboardService.todos(),
    reportService.recent(6),
  ])
  data.value = d
  todos.value = t
  recentReports.value = r
  /* 概览接口不返回项目明细，Top5 直接取已加载的项目列表（按进度倒排），
     否则这张卡永远是「暂无项目」 */
  topProjects.value = [...app.projects]
    .sort((a, b) => (b.progress ?? 0) - (a.progress ?? 0))
    .slice(0, 5)
    .map((p) => ({ id: p.id, name: p.name, progress: p.progress ?? 0, status: p.status }))
})

useDashboardRefresh(retry)

onMounted(retry)

const project = computed(() => app.currentProject)
const statusOpt = computed(
  () => PROJECT_STATUS.find((s: Option<ProjectStatus>) => s.value === project.value?.status) ?? PROJECT_STATUS[0]!,
)
const remain = computed(() => (project.value ? projectService.remainDays(project.value) : null))

const stats = computed(() => {
  const d = data.value
  return [
    { label: '项目总数', value: d?.stats.total ?? 0, unit: '个', hint: canView('cost') ? `合同总额 ${money(d?.stats.totalAmount ?? 0, true)}` : '在建与待开工', tone: 'accent' as const, icon: FolderKanban, spark: d?.spark.projects },
    { label: '施工中', value: d?.stats.building ?? 0, unit: '个', hint: '正在现场作业', tone: 'teal' as const, icon: HardHat, spark: undefined },
    { label: '待验收', value: d?.stats.accepting ?? 0, unit: '个', hint: '等待甲方确认', tone: 'violet' as const, icon: ClipboardCheck, spark: undefined },
    { label: '延期项目', value: d?.stats.delayed ?? 0, unit: '个', hint: (d?.stats.delayed ?? 0) > 0 ? '需要关注' : '无延期风险', tone: (d?.stats.delayed ?? 0) > 0 ? ('risk' as const) : ('ok' as const), icon: CalendarClock, spark: undefined },
  ]
})

/* ---------- 预警带：首屏先回答「今天要不要动手」 ---------- */
const alertTiles = computed(() => {
  const a = data.value?.alerts
  if (!a) return []
  const tiles = [
    {
      key: 'pay',
      show: canView('cost') || canView('contract'),
      count: a.overduePayments.count,
      label: '逾期回款',
      desc: a.overduePayments.count
        ? `最长逾期 ${a.overduePayments.maxDays} 天 · 未收 ${money(a.overduePayments.amount, true)}`
        : '无逾期',
      action: '去催收',
      to: '/contracts',
      icon: CalendarClock,
      cls: 'border-risk/40 bg-risk/10 text-risk',
    },
    {
      key: 'contract',
      show: canView('contract'),
      count: a.expiringContracts.count + a.expiringContracts.expired,
      label: '合同到期',
      desc: a.expiringContracts.expired
        ? `已过期 ${a.expiringContracts.expired} 份，30 天内 ${a.expiringContracts.count} 份`
        : `30 天内到期 ${a.expiringContracts.count} 份`,
      action: '去续签',
      to: '/contracts',
      icon: ClipboardCheck,
      cls: 'border-warn/40 bg-warn/10 text-warn',
    },
    {
      key: 'approve',
      show: canView('purchase') || canView('change'),
      count: a.pendingApprovals.purchases + a.pendingApprovals.changes,
      label: '待审批',
      desc: `采购 ${a.pendingApprovals.purchases} · 变更 ${a.pendingApprovals.changes}`,
      action: '去审批',
      to: '/inventory?tab=purchases',
      icon: ClipboardList,
      cls: 'border-accent/40 bg-accent/10 text-accent',
    },
    {
      key: 'stock',
      show: canView('material'),
      count: a.lowStock,
      label: '低于安全库存',
      desc: a.lowStock ? '影响现场领用，建议补货' : '库存充足',
      action: '去补货',
      to: '/inventory',
      icon: PackagePlus,
      cls: 'border-warn/40 bg-warn/10 text-warn',
    },
  ]
  return tiles.filter((t) => t.show && t.count > 0)
})

/* ---------- 最近单据：采购 / 出入库 / 回款 混流 ---------- */
const recentDocs = computed(() => data.value?.recentDocs ?? [])
const DOC_META = {
  purchase: { label: '采购', cls: 'bg-accent/12 text-accent' },
  in: { label: '入库', cls: 'bg-ok/12 text-ok' },
  out: { label: '出库', cls: 'bg-warn/12 text-warn' },
  pay: { label: '回款', cls: 'bg-violet/12 text-violet' },
} as const

/* ---------- 资金视角两张图 ---------- */
const paymentOption = computed(() => {
  const rows = data.value?.paymentTrend ?? []
  const wan = (v: number) => (v >= 10000 ? `${Math.round(v / 10000)}万` : String(v))
  return {
    grid: { left: 8, right: 12, top: 28, bottom: 4, containLabel: true },
    tooltip: { trigger: 'axis' },
    legend: { right: 0, top: 0, itemWidth: 8, itemHeight: 8, textStyle: { color: chartTheme.value.textDim, fontSize: 10 } },
    xAxis: {
      type: 'category',
      data: rows.map((r) => r.month),
      axisLine: { lineStyle: { color: chartTheme.value.line } },
      axisTick: { show: false },
      axisLabel: { color: chartTheme.value.textDim, fontSize: 10 },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: chartTheme.value.line } },
      axisLabel: { color: chartTheme.value.textDim, fontSize: 10, formatter: wan },
    },
    series: [
      { name: '计划回款', type: 'bar', barMaxWidth: 14, itemStyle: { color: 'rgba(10,132,255,0.35)', borderRadius: [4, 4, 0, 0] }, data: rows.map((r) => r.plan) },
      { name: '实收', type: 'bar', barMaxWidth: 14, itemStyle: { color: '#30D158', borderRadius: [4, 4, 0, 0] }, data: rows.map((r) => r.actual) },
    ],
  }
})

const paymentHasData = computed(() => (data.value?.paymentTrend ?? []).some((r) => r.plan > 0 || r.actual > 0))
const marginRows = computed(() => data.value?.marginTop ?? [])
const marginOption = computed(() => {
  const rows = [...marginRows.value].reverse()
  return {
    grid: { left: 8, right: 40, top: 8, bottom: 4, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: {
      type: 'value',
      max: 100,
      splitLine: { lineStyle: { color: chartTheme.value.line } },
      axisLabel: { color: chartTheme.value.textDim, fontSize: 10, formatter: '{value}%' },
    },
    yAxis: {
      type: 'category',
      data: rows.map((r) => r.name),
      axisLine: { lineStyle: { color: chartTheme.value.line } },
      axisTick: { show: false },
      axisLabel: { color: chartTheme.value.textDim, fontSize: 11, width: 96, overflow: 'truncate' },
    },
    series: [
      {
        type: 'bar',
        barMaxWidth: 14,
        data: rows.map((r) => ({
          value: r.rate,
          itemStyle: {
            color: r.rate >= 25 ? '#30D158' : r.rate >= 10 ? '#0A84FF' : '#FF9F0A',
            borderRadius: [0, 4, 4, 0],
          },
        })),
        label: { show: true, position: 'right', color: chartTheme.value.textDim, fontSize: 10, formatter: '{c}%' },
      },
    ],
  }
})

const todayCards = computed(() => {
  const t = data.value?.today
  return [
    // 只有三种语义色：进行中/待办（蓝）、已完成（绿）、异常（红）。
    // 原来六个格子六种颜色，等于没有颜色——看不出该先看哪个。
    { label: '今日任务', value: t?.tasks ?? 0, icon: ListChecks, color: '#0A84FF', to: '/tasks' },
    { label: '今日施工人员', value: t?.workers ?? 0, icon: HardHat, color: '#0A84FF', to: '/reports' },
    { label: '今日完成任务', value: t?.doneTasks ?? 0, icon: ListChecks, color: '#30D158', to: '/tasks' },
    { label: '待处理问题', value: t?.openIssues ?? 0, icon: TriangleAlert, color: '#FF453A', to: '/issues' },
    { label: '待提交日报', value: t?.missingReports ?? 0, icon: ClipboardList, color: '#0A84FF', to: '/reports' },
    { label: '待归还工具', value: t?.overdueTools ?? 0, icon: Wrench, color: '#FF453A', to: '/tools' },
  ]
})

const QUICK = [
  { label: '新增任务', icon: ListChecks, to: '/tasks?new=1', color: '#0A84FF' },
  { label: '填写日报', icon: ClipboardList, to: '/reports?new=1', color: '#30D158' },
  { label: '材料入库', icon: PackagePlus, to: '/inventory?new=in', color: '#40C8E0' },
  { label: '材料出库', icon: Truck, to: '/inventory?new=out', color: '#FF9F0A' },
  { label: '新增设备', icon: Cpu, to: '/devices?new=1', color: '#BF5AF2' },
  { label: '借用工具', icon: Wrench, to: '/tools?new=borrow', color: '#5E5CE6' },
  { label: '提交问题', icon: TriangleAlert, to: '/issues?new=1', color: '#FF453A' },
  { label: '上传照片', icon: Camera, to: '/photos?new=1', color: '#FF375F' },
]

/* 页内页签：只做锚点跳转，不改变数据口径，切页签不会误导「筛选了数据」 */
const TABS = computed(() => [
  { id: 'sec-overview', label: '总览' },
  { id: 'sec-today', label: '现场' },
  { id: 'sec-finance', label: '经营' },
  { id: 'sec-docs', label: '单据' },
  { id: 'sec-ops', label: '趋势' },
  { id: 'sec-reports', label: '日报' },
].filter(t => {
  if (t.id === 'sec-finance') return canView('cost') || canView('device') || canView('material')
  if (t.id === 'sec-docs') return canView('material') || canView('purchase') || canView('contract')
  return true
}))
const activeTab = ref('sec-overview')
function jumpTab(id: string) {
  activeTab.value = id
  document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' })
}

const chartTheme = useChartTheme()

const trendOption = computed(() => {
  const trend = data.value?.trend ?? []
  return {
    grid: { left: 8, right: 12, top: 18, bottom: 4, containLabel: true },
    xAxis: {
      type: 'category',
      data: trend.map((t) => t.date.slice(5)),
      axisLine: { lineStyle: { color: chartTheme.value.line } },
      axisTick: { show: false },
      axisLabel: { color: chartTheme.value.textDim, fontSize: 10, interval: 2 },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: chartTheme.value.line } },
      axisLabel: { color: chartTheme.value.textDim, fontSize: 10 },
    },
    series: [
      {
        type: 'line',
        smooth: true,
        symbol: 'none',
        data: trend.map((t) => t.hours),
        lineStyle: { width: 2, color: '#0A84FF', shadowColor: 'rgba(10,132,255,0.5)', shadowBlur: 12 },
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: 'rgba(10,132,255,0.34)' },
              { offset: 1, color: 'rgba(10,132,255,0)' },
            ],
          },
        },
      },
    ],
  }
})





/* ---------- 成本完整度：利润可信度约束 ---------- */
const { canView, canEdit, role } = usePermission()
const fieldLinks = computed(() => [
  { label:'填写日报', to:'/reports?new=1', icon:ClipboardList, show:canEdit('report') },
  { label:'施工任务', to:'/tasks', icon:ListChecks, show:canView('task') },
  { label:'库存中心', to:'/inventory', icon:PackagePlus, show:canView('material') },
  { label:'提交问题', to:'/issues?new=1', icon:TriangleAlert, show:canEdit('issue') },
].filter(a=>a.show))
const modes = computed(() => [
  { id:'site',label:'施工现场',links:fieldLinks.value },
  { id:'stock',label:'采购仓库',links:[
    {label:'采购入库',to:'/inventory?new=in',icon:PackagePlus,show:canEdit('material')},
    {label:'调拨到项目',to:'/inventory?new=transfer',icon:Truck,show:canEdit('material')},
    {label:'设备台账',to:'/inventory?tab=devices',icon:Cpu,show:canView('material') && canView('device')},
  ].filter(a=>a.show) },
  { id:'finance',label:'财务经营',links:[
    {label:'合同回款',to:'/contracts',icon:ClipboardList,show:canView('contract')},
    {label:'采购与应付',to:'/inventory?tab=purchases',icon:Truck,show:canView('purchase')&&canView('material')},
    {label:'项目成本',to:'/costs',icon:ListChecks,show:canView('cost')},
    {label:'结算台账',to:'/settlement',icon:FolderKanban,show:canView('settlement')},
  ].filter(a=>a.show) },
].filter(m=>m.links.length))
const modeKey = 'projectos.shortcuts.' + sessionStorage.getItem('projectos.server.workspace') + '.' + role.value
const pickedMode = ref(sessionStorage.getItem(modeKey) || 'site')
const currentMode = computed(()=>modes.value.find(m=>m.id===pickedMode.value)?.id || modes.value[0]?.id)
const activeLinks = computed(()=>modes.value.find(m=>m.id===currentMode.value)?.links || [])
function chooseMode(id:string) { pickedMode.value=id;sessionStorage.setItem(modeKey,id) }
const confirmKey = computed(() => `projectos.cost.confirm.${new Date().toISOString().slice(0, 10)}`)
const marginWarnOpen = ref(false)
const costCovered = computed(() => data.value?.finance.covered ?? 0)
const costMissing = computed(() => data.value?.finance.missing ?? [])
const costBuckets = computed(() => data.value?.finance.costBuckets ?? [])
const marginRate = computed(() => data.value?.finance.profitRate ?? 0)

/** 毛利率明显偏高（>60%）且成本没录全时，逼着人确认一次，避免把"没记全"读成"太赚了" */
function checkMargin() {
  // 看不到成本模块的人（一线员工）不该被「成本没录全」追着确认
  if (!canView('cost')) return
  if (marginRate.value <= 60) return
  if (!data.value?.finance.complete) {
    try { if (localStorage.getItem(confirmKey.value) === '1') return } catch { /* 隐私模式忽略 */ }
    marginWarnOpen.value = true
  }
}

/* ---------- 演示数据隔离 ---------- */
const demoProjects = computed(() => data.value?.demo.projects ?? 0)
const demoHidden = computed(() => data.value?.demo.hidden ?? false)

async function toggleDemo() {
  setHideDemo(!demoHidden.value)
  await retry()
}

function confirmCostChecked() {
  try { localStorage.setItem(confirmKey.value, '1') } catch { /* 忽略 */ }
  marginWarnOpen.value = false
}

function gotoSettle() {
  marginWarnOpen.value = false
  void router.push('/costs')
}

watch(() => data.value, (v) => { if (v) checkMargin() }, { immediate: true })
</script>

<template>
  <div class="page-surface anim-in work-dashboard">
    <PageHeader
      title="工作台概览"
      subtitle="项目进度与今日安排"
      :icon="LayoutDashboard"
    />

    <section class="work-launch" aria-label="当前项目与常用操作">
      <div class="work-scope">
        <div class="lg:hidden"><ProjectSwitcher /></div>
        <strong class="hidden min-w-0 truncate lg:block">{{project?.name || '请选择项目'}}</strong>
        <span v-if="project" class="work-percent">进度 {{project.progress ?? 0}}%</span>
        <button v-if="project" type="button" @click="router.push('/projects/'+project.id)">项目详情 →</button>
      </div>
      <div class="work-modes" role="group" aria-label="切换快捷操作">
        <button v-for="mode in modes" :key="mode.id" type="button" :aria-pressed="mode.id===currentMode" @click="chooseMode(mode.id)">{{mode.label}}</button>
      </div>
      <nav class="field-actions home-links" aria-label="常用操作" :style="{'--items':activeLinks.length}">
        <button v-for="a in activeLinks" type="button" :key="a.to" @click="router.push(a.to)">
          <component :is="a.icon" :size="20" class="text-accent" />{{ a.label }}
        </button>
      </nav>
    </section>
    <section v-if="!loading && !error && canView('todo')" class="work-inbox">
      <header><strong>待我处理 · 全部项目</strong><button @click="router.push('/todos')">全部待办（{{todos.length}}） →</button></header>
      <button v-for="item in todos.slice(0,4)" :key="item.id" class="inbox-row" @click="router.push(item.route || '/todos')"><span>{{labelOf(PRIORITY,item.priority)}}</span><strong>{{item.title}}</strong><small>{{item.desc}}</small><span>›</span></button>
      <p v-if="!todos.length" class="py-2 text-sm text-ink-3">目前没有待办事项</p>
    </section>
    <div class="jump-links no-scrollbar -mt-1 mb-2 flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-full bg-nv-2/70 p-1 pr-2">
      <button
        v-for="t in TABS" :aria-controls="t.id" :aria-current="activeTab === t.id ? 'location' : undefined"
        :key="t.id"
        type="button"
        class="shrink-0 rounded-full px-3 py-1.5 text-[12.5px] transition-all duration-200"
        :class="
          activeTab === t.id
            ? 'tab-pill-active font-medium text-ink-1 shadow-[0_1px_2px_rgba(0,0,0,0.06),0_8px_18px_-14px_rgba(0,0,0,0.4)]'
            : 'text-ink-3 hover:text-ink-1'
        "
        @click="jumpTab(t.id)"
      >
        {{ t.label }}
      </button>
    </div>

    <div v-if="loading" class="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <GlassCard v-for="i in 4" :key="i"><GlassSkeleton :lines="3" /></GlassCard>
    </div>

    <GlassCard v-else-if="error" class="mt-3">
      <div class="flex flex-col items-center gap-3 py-10 text-center">
        <TriangleAlert class="h-8 w-8 text-risk" />
        <p class="text-[13px] text-ink-2">加载失败：{{ error }}</p>
        <GlassButton tone="accent" @click="retry">重新加载</GlassButton>
      </div>
    </GlassCard>

    <template v-else>
      <div
        v-if="demoProjects > 0"
        class="mb-3 rounded-[14px] border px-3.5 py-2.5 text-[12px] leading-relaxed sm:flex sm:items-center sm:gap-3"
        :class="demoHidden ? 'border-glass-line-2/60 text-ink-3' : 'border-warn/40 bg-warn/10'"
      >
        <span v-if="!demoHidden" class="block text-warn sm:flex-1">当前有 {{ demoProjects }} 个项目是演示数据（demo- 前缀），利润、回款、健康度都会被它们影响。</span>
        <span v-else class="block sm:flex-1">已隐藏 {{ demoProjects }} 个演示项目，下面只统计真实数据。</span>
        <button
          type="button"
          class="mt-1.5 shrink-0 rounded-full border border-glass-line-2 bg-nv-3 px-3 py-1 text-[12px] font-medium text-ink-1 transition-colors hover:bg-nv-4 active:bg-nv-4 sm:mt-0"
          @click="toggleDemo"
        >
          {{ demoHidden ? '显示演示数据' : '隐藏演示数据' }}
        </button>
      </div>

      <!-- 成本核对提示：从模态改成页内横幅，不挡首屏 -->
      <div
        v-if="marginWarnOpen && role!=='worker'"
        class="mb-3 rounded-[14px] border border-warn/40 bg-warn/10 px-3.5 py-2.5 text-[12px] leading-relaxed sm:flex sm:items-center sm:gap-3"
      >
        <div class="sm:flex-1">
          <p class="font-medium text-warn">
            成本可能没录全：合同结余率 {{ marginRate }}%，成本只录了 {{ costCovered }}/4 类<template v-if="costMissing.length">（缺 {{ costMissing.join('、') }}）</template>
          </p>
          <p class="mt-0.5 text-ink-3">未发生成本尚未扣除。请核对分包应结、材料领用和未入账费用。</p>
        </div>
        <div class="mt-2 flex shrink-0 gap-2 sm:mt-0">
          <button
            type="button"
            class="rounded-full border border-glass-line-2 bg-nv-3 px-3 py-1 text-[12px] font-medium text-ink-1 transition-colors hover:bg-nv-4 active:bg-nv-4"
            @click="confirmCostChecked"
          >
            今天不再提示
          </button>
          <button
            type="button"
            class="rounded-full bg-warn px-3 py-1 text-[12px] font-medium text-white transition-opacity active:opacity-80"
            @click="gotoSettle"
          >
            去补成本
          </button>
        </div>
      </div>

      <!-- 0. 预警带：有就置顶，没事不占地方 -->
      <section v-if="alertTiles.length" class="mb-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label="经营预警">
        <button
          v-for="a in alertTiles"
          :key="a.key"
          type="button"
          class="focus-ring group flex items-center gap-2.5 rounded-[14px] border px-3 py-2.5 text-left transition-colors hover:brightness-105"
          :class="a.cls"
          @click="router.push(a.to)"
        >
          <component :is="a.icon" class="h-4 w-4 shrink-0" :stroke-width="1.9" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[12.5px] font-medium">{{ a.label }} <span class="t-num">{{ a.count }}</span></span>
            <span class="mt-0.5 block truncate text-[11.5px] opacity-80">{{ a.desc }}</span>
          </span>
          <span class="shrink-0 text-[11.5px] opacity-70 group-hover:opacity-100">{{ a.action }} ›</span>
        </button>
      </section>
      <p v-else class="mb-3 flex items-center gap-2 rounded-[14px] border border-ok/30 bg-ok/8 px-3 py-2 text-[12px] text-ok">
        <span class="grid h-4 w-4 place-items-center rounded-full bg-ok/15">✓</span>
        经营无异常：无逾期回款、无 30 天内到期合同、无待审批单据、无低于安全库存
      </p>

      <!-- 1. 核心统计 -->
      <section id="sec-overview" class="scroll-mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <GlassStat
          v-for="s in stats"
          :key="s.label"
          :label="s.label"
          :value="s.value"
          :unit="s.unit"
          :hint="s.hint"
          :tone="s.tone"
          :icon="s.icon"
          :spark="s.spark"
          :quiet="Number(s.value) === 0"
        />
      </section>

      <!-- 2. 当前项目 + 今日工作 -->
      <section id="sec-today" class="mt-3 scroll-mt-4 space-y-3">
        <GlassCard glow="accent" padding="lg">
          <template #header>
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <GlassBadge :label="statusOpt.label" :tone="statusOpt.tone" />
                  <span class="t-num text-[12px] text-ink-3">{{ project?.code }}</span>
                </div>
                <h2 class="t-display mt-2 text-[20px] font-semibold text-ink-1">{{ project?.name ?? '暂无项目' }}</h2>
                <p class="mt-0.5 text-[12.5px] text-ink-3">{{ [project?.customer,project?.address].filter(Boolean).join(' · ') }}</p>
              </div>
              <button
                type="button"
                class="focus-ring group inline-flex items-center gap-1 rounded-full bg-nv-4 px-3 py-1.5 text-[12px] text-ink-2 transition-colors hover:bg-nv-5 hover:text-ink-1"
                @click="router.push(`/projects/${project?.id}`)"
              >
                项目详情
                <ArrowRight class="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </button>
            </div>
          </template>

          <div class="mb-5">
            <div class="mb-2 flex items-end justify-between">
              <span class="text-[12.5px] text-ink-3">总体进度</span>
              <span class="t-num t-display text-[30px] font-semibold leading-none text-ink-1">
                {{ project?.progress ?? 0 }}<span class="text-[15px] text-ink-3">%</span>
              </span>
            </div>
            <GlassProgress :value="project?.progress ?? 0" size="lg" tone="accent" />
          </div>

          <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div class="rounded-[16px] bg-nv-1 p-3">
              <p class="flex items-center gap-1.5 text-[12px] text-ink-3">
                <CalendarClock class="h-3.5 w-3.5" />计划开始
              </p>
              <p class="t-num mt-1 text-[14px] text-ink-1">{{ fmtDate(project?.startDate) }}</p>
            </div>
            <div class="rounded-[16px] bg-nv-1 p-3">
              <p class="flex items-center gap-1.5 text-[12px] text-ink-3">
                <CalendarClock class="h-3.5 w-3.5" />计划结束
              </p>
              <p class="t-num mt-1 text-[14px] text-ink-1">{{ fmtDate(project?.endDate) }}</p>
            </div>
            <div class="rounded-[16px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">剩余天数</p>
              <p
                class="t-num mt-1 text-[14px]"
                :class="(remain ?? 0) < 0 ? 'text-risk' : (remain ?? 0) < 15 ? 'text-warn' : 'text-ink-1'"
              >
                {{ remain === null ? '—' : remain < 0 ? `超期 ${Math.abs(remain)} 天` : `${remain} 天` }}
              </p>
            </div>
            <div class="rounded-[16px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">项目负责人</p>
              <div class="mt-1 flex items-center gap-1.5">
                <GlassAvatar
                  v-if="project"
                  :name="empName(project.ownerId)"
                  :hue="220"
                  :size="20"
                  :ring="false"
                />
                <p class="truncate text-[14px] text-ink-1">{{ empName(project?.ownerId) }}</p>
              </div>
            </div>
          </div>

          <!-- 阶段进度 -->
          <div class="mt-5">
            <p class="mb-3 text-[12.5px] font-medium text-ink-2">阶段进度</p>
            <div class="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-3">
              <div v-for="ph in project?.phases ?? []" :key="ph.id">
                <GlassProgress :value="ph.progress" size="thin" :label="ph.name" show-value />
              </div>
            </div>
          </div>
        </GlassCard>

        <div class="grid gap-3 lg:grid-cols-[1.55fr_1fr]">
          <GlassCard title="今日工作" subtitle="截至今天的现场执行情况" padding="md">
            <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-3">
              <button
                v-for="c in todayCards"
                :key="c.label"
                type="button"
                class="focus-ring group flex flex-col justify-center rounded-[16px] bg-nv-1 p-3 text-left transition-[background-color,transform] duration-200 hover:bg-nv-4 active:scale-[0.97]"
                @click="router.push(c.to)"
              >
                <span
                  class="grid h-8 w-8 place-items-center rounded-[11px]"
                  :style="{ background: c.color + (c.value === 0 ? '0F' : '1F') }"
                >
                  <component
                    :is="c.icon"
                    class="h-4 w-4"
                    :style="{ color: c.color, opacity: c.value === 0 ? 0.45 : 1 }"
                    :stroke-width="1.9"
                  />
                </span>
                <p
                  class="t-num mt-2 font-semibold leading-none"
                  :class="c.value === 0 ? 'text-[18px] text-ink-4' : 'text-[22px] text-ink-1'"
                >
                  {{ c.value }}
                </p>
                <p class="mt-1 truncate text-[12px] text-ink-3">{{ c.label }}</p>
              </button>
            </div>
          </GlassCard>

          <GlassCard v-if="role !== 'worker'" title="项目快捷操作" padding="md">
            <div class="grid grid-cols-4 gap-2">
              <button
                v-for="a in QUICK"
                :key="a.label"
                type="button"
                class="focus-ring group flex flex-col items-center justify-center gap-1.5 rounded-[14px] p-2 transition-transform active:scale-95"
                @click="router.push(a.to)"
              >
                <span
                  class="grid h-10 w-10 place-items-center rounded-[14px] transition-transform duration-200 group-hover:scale-105"
                  :style="{ background: a.color + '1F', boxShadow: `0 6px 16px -8px ${a.color}90` }"
                >
                  <component :is="a.icon" class="h-4.5 w-4.5" :style="{ color: a.color }" :stroke-width="1.9" />
                </span>
                <span class="text-[12px] text-ink-3 group-hover:text-ink-2">{{ a.label }}</span>
              </button>
            </div>
          </GlassCard>
        </div>
      </section>

      <!-- 2.5 六区资源总览：财务 / 设备 / 材料 -->
      <section id="sec-finance" class="mt-3 scroll-mt-4 columns-1 gap-3 lg:columns-3 [&>*]:mb-3 [&>*]:break-inside-avoid">
        <GlassCard v-if="canView('cost')" title="财务总览" subtitle="按项目合同额减已录成本，未扣未完工程成本" padding="md">
          <div class="grid grid-cols-2 gap-2.5">
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">合同总额</p>
              <p class="t-num mt-1 text-[17px] font-semibold text-ink-1">{{ money(data?.finance.contract ?? 0, true) }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">累计成本</p>
              <p class="t-num mt-1 text-[17px] font-semibold text-ink-1">{{ money(data?.finance.cost ?? 0, true) }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">合同减已录成本</p>
              <p class="t-num mt-1 text-[17px] font-semibold" :class="(data?.finance.profit ?? 0) >= 0 ? 'text-ok' : 'text-risk'">
                {{ money(data?.finance.profit ?? 0, true) }}
              </p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">合同结余率</p>
              <p class="t-num mt-1 text-[17px] font-semibold text-ink-1">{{ data?.finance.profitRate ?? 0 }}%</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">设备/材料成本</p>
              <p class="t-num mt-1 text-[14px] text-ink-1">{{ money(data?.finance.deviceCost ?? 0, true) }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">施工成本</p>
              <p class="t-num mt-1 text-[14px] text-ink-1">{{ money(data?.finance.buildCost ?? 0, true) }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">已回款</p>
              <p class="t-num mt-1 text-[14px] text-accent">{{ money(data?.finance.received ?? 0, true) }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">合同未收</p>
              <p class="t-num mt-1 text-[14px] text-warn">{{ money(data?.finance.receivable ?? 0, true) }}</p>
            </div>
          </div>

          <div
            class="mt-2.5 rounded-[14px] border px-3 py-2 text-[12px]"
            :class="costCovered >= 3 ? 'border-glass-line-2/60 text-ink-3' : 'border-warn/40 bg-warn/10 text-warn'"
          >
            <div class="flex flex-wrap items-center justify-between gap-1">
              <span>成本完整度 {{ costCovered }}/4</span>
              <span v-if="costMissing.length">缺：{{ costMissing.join('、') }}，利润仅供参考</span>
              <span v-else>四类齐全</span>
            </div>
            <div class="mt-1.5 flex flex-wrap gap-1.5">
              <span
                v-for="b in costBuckets"
                :key="b.key"
                class="rounded-full px-2 py-0.5"
                :class="b.amount > 0 ? 'bg-ok/12 text-ok' : 'bg-warn/15 text-warn'"
              >
                {{ b.label }}{{ b.amount > 0 ? '已录' : '未录' }}
              </span>
            </div>
          </div>
        </GlassCard>

        <ReceivablesCard v-if="data && canView('cost')" :receivables="data.receivables" :proj-name="projName" />

        <GlassCard v-if="canView('device')" title="设备状态" subtitle="全公司设备分布" padding="md">
          <div class="grid grid-cols-2 gap-2.5">
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">设备总数</p>
              <p class="t-num mt-1 text-[22px] font-semibold text-ink-1">{{ data?.device.total ?? 0 }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">已安装</p>
              <p class="t-num mt-1 text-[22px] font-semibold text-ok">{{ data?.device.installed ?? 0 }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">已调试</p>
              <p class="t-num mt-1 text-[22px] font-semibold text-accent">{{ data?.device.debugged ?? 0 }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">故障</p>
              <p class="t-num mt-1 text-[22px] font-semibold" :class="(data?.device.faulty ?? 0) > 0 ? 'text-risk' : 'text-ink-2'">
                {{ data?.device.faulty ?? 0 }}
              </p>
            </div>
          </div>
        </GlassCard>

        <GlassCard v-if="canView('material')" title="物料库存" subtitle="库存预警 + 本月消耗" padding="md">
          <div class="grid grid-cols-2 gap-2.5">
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">物料种类</p>
              <p class="t-num mt-1 text-[22px] font-semibold text-ink-1">{{ data?.material.total ?? 0 }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">低库存</p>
              <p class="t-num mt-1 text-[22px] font-semibold" :class="(data?.material.lowStock ?? 0) > 0 ? 'text-warn' : 'text-ink-2'">
                {{ data?.material.lowStock ?? 0 }}
              </p>
            </div>
            <div class="col-span-2 rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">本月出库金额</p>
              <p class="t-num mt-1 text-[16px] font-semibold text-ink-1">
                <span class="text-accent">{{ money(data?.material.monthOutAmount ?? 0, true) }}</span>
              </p>
            </div>
          </div>
        </GlassCard>
      </section>

      <!-- 2.8 最近单据：采购/出入库/回款混流，比单看合同更贴现场 -->
      <section v-if="recentDocs.length" id="sec-docs" class="mt-3 scroll-mt-4">
        <GlassCard title="最近单据" subtitle="采购、出入库、回款按时间混排" padding="md">
          <template #action>
            <button type="button" class="text-[12px] text-accent transition-opacity hover:opacity-70" @click="router.push('/inventory')">
              进库存中心
            </button>
          </template>
          <ul class="grid gap-1.5">
            <li v-for="d in recentDocs" :key="d.id + d.type">
              <button
                type="button"
                class="focus-ring flex w-full items-center gap-2.5 rounded-[12px] px-2 py-2 text-left transition-colors hover:bg-nv-3"
                @click="router.push(d.route)"
              >
                <span class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium" :class="DOC_META[d.type].cls">{{ DOC_META[d.type].label }}</span>
                <span class="t-num shrink-0 text-[11.5px] text-ink-4">{{ fmtDate(d.date).slice(5) }}</span>
                <span class="min-w-0 flex-1 truncate text-[12.5px] text-ink-1">{{ d.label }}</span>
                <span class="t-num shrink-0 text-[12.5px]" :class="d.type === 'pay' ? 'text-ok' : 'text-ink-2'">{{ money(d.amount, true) }}</span>
                <span class="shrink-0 text-[11px] text-ink-4">{{ d.code }}</span>
              </button>
            </li>
          </ul>
        </GlassCard>
      </section>

      <!-- 3. 图表 + 待办 + 日报 -->
      <section id="sec-ops" class="mt-3 grid scroll-mt-4 gap-3">
        <div class="grid gap-3 sm:grid-cols-[1.35fr_1fr]">
          <GlassCard title="近 14 天工时趋势" subtitle="全项目人工投入（小时）">
            <EChart :option="trendOption" :height="196" />
          </GlassCard>
          <GlassCard title="Top 5 项目进度">
            <div class="flex flex-col gap-2 py-1">
              <div v-for="p in topProjects" :key="p.id" class="flex items-center justify-between text-[12px]">
                <span class="text-ink-1 truncate max-w-[120px]">{{ p.name }}</span>
                <span class="text-ink-2">{{ p.progress }}%</span>
              </div>
              <div v-if="!topProjects.length" class="text-ink-2 text-[12px] py-4 text-center">暂无项目</div>
            </div>
          </GlassCard>
        </div>

        <div v-if="canView('cost') || canView('contract')" class="grid gap-3 sm:grid-cols-[1.35fr_1fr]">
          <GlassCard title="回款：计划 vs 实收" subtitle="近 6 个月，看钱有没有按计划回来">
            <EChart v-if="paymentHasData" :option="paymentOption" :height="196" />
            <GlassEmpty v-else compact text="近 6 个月没有回款计划或实收记录" />
          </GlassCard>
          <GlassCard title="项目毛利率 TOP5" subtitle="合同额 − 已录成本">
            <EChart v-if="marginRows.length" :option="marginOption" :height="196" />
            <GlassEmpty v-else compact text="暂无项目毛利数据" />
          </GlassCard>
        </div>

      </section>

      <!-- 4. 最近日报 -->
      <section id="sec-reports" class="mt-3 scroll-mt-4">
        <GlassCard title="最近日报" subtitle="现场人员提交的工作记录">
          <template #action>
            <button
              type="button"
              class="text-[12px] text-accent transition-opacity hover:opacity-70"
              @click="router.push('/reports')"
            >
              查看全部
            </button>
          </template>
          <div v-if="!recentReports.length"><GlassEmpty compact text="暂无日报" /></div>
          <ul v-else class="grid gap-2 lg:grid-cols-2">
            <li
              v-for="r in recentReports"
              :key="r.id"
              class="flex items-start gap-3 rounded-[16px] bg-nv-1 p-3 transition-colors hover:bg-nv-3"
            >
              <GlassAvatar :name="empName(r.employeeId)" :hue="(r.employeeId.charCodeAt(4) * 37) % 360" :size="32" />
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2">
                  <span class="text-[13px] font-medium text-ink-1">{{ empName(r.employeeId) }}</span>
                  <span class="t-num text-[12px] text-ink-4">{{ relativeDay(r.date) }}</span>
                  <GlassBadge :label="`${r.hours}h`" tone="accent" size="xs" :dot="false" />
                </div>
                <p class="mt-1 line-clamp-2 text-[12px] leading-relaxed text-ink-3">{{ r.content }}</p>
              </div>
            </li>
          </ul>
        </GlassCard>
      </section>
    </template>

  </div>
</template>
