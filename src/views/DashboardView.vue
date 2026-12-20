<script setup lang="ts">
/** 工作台：回答"今天该关注什么"的第一屏 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import ProjectSwitcher from '@/components/common/ProjectSwitcher.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { defineAsyncComponent } from 'vue'
/** 图表组件异步化：只有图表区进入视口才去拉 echarts 那一大块 */
const EChart = defineAsyncComponent(() => import('@/components/charts/EChart.vue'))
import { useInView } from '@/composables/useInView'
import CountUp from '@/components/glass/CountUp.vue'
import { tweenNumber } from '@/utils/motion'
import ReceivablesCard from '@/components/dashboard/ReceivablesCard.vue'
import { useAppStore } from '@/stores/app'
import { usePermission } from '@/composables/usePermission'
import { dashboardService, type DashboardData } from '@/services/dashboardService'
import { projectService } from '@/services/projectService'
import { useLookups } from '@/composables/useLookups'
import { useChartTheme } from '@/composables/useChartTheme'
import { useLoad } from '@/composables/useLoad'
import { useDashboardRefresh } from '@/composables/useAutoRefresh'
import { setHideDemo } from '@/utils/demoData'
import { fmtDate, money, relativeDay } from '@/utils'
import { PROJECT_STATUS, type Option } from '@/constants'
import type { DailyReport, ProjectStatus, TodoItem } from '@/models'
import {
  ArrowRight,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  HardHat,
  LayoutDashboard,
  ListChecks,
  PackagePlus,
  TriangleAlert,
  Wrench,
} from '@lucide/vue'

const app = useAppStore()
const router = useRouter()
/* 权限解构放在最前面：Hero / 指标带等 computed 会用到，后置声明会触发 TDZ */
const { canView, role } = usePermission()
const { empName, projName } = useLookups()

const data = ref<DashboardData | null>(null)
const todos = ref<TodoItem[]>([])
const recentReports = ref<DailyReport[]>([])

const topProjects = ref<{ id: string; name: string; progress: number; status: ProjectStatus }[]>([])

const { loading, error, retry } = useLoad(async () => {
  /* r207：一个请求拿全首屏（后端复用同一套 service 计算，数字与旧算法一致） */
  const bundle = await dashboardService.home()
  data.value = bundle.overview
  todos.value = bundle.todos
  recentReports.value = bundle.recentReports
  /* Top5 按进度倒排，优先用聚合接口带回的项目，缺省再退回本地缓存 */
  const src = bundle.projects?.length ? bundle.projects : app.projects
  topProjects.value = [...src]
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
  pay: { label: '回款', cls: 'bg-violet/12 text-[var(--badge-violet-fg)]' },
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

/* ---------- Hero：一屏一个主角 ---------- */
/** 进度环用 conic-gradient 画：为画一个圈引图表库不划算。
 *  r219：环的度数走 rAF 插值（anime outExpo），数字与弧线同一条曲线，不会一个跳一个滑。 */
const ringPct = ref(0)
let stopRing: (() => void) | null = null
const ringTarget = computed(() => Math.max(0, Math.min(100, project.value?.progress ?? 0)))
watch(
  ringTarget,
  (to) => {
    stopRing?.()
    stopRing = tweenNumber(to, {
      from: ringPct.value,
      duration: 760,
      onUpdate: (n) => {
        ringPct.value = n
      },
    })
  },
  { immediate: true },
)
onUnmounted(() => stopRing?.())
const ringStyle = computed(() => ({ background: `conic-gradient(var(--color-accent) ${ringPct.value * 3.6}deg, var(--color-nv-3) 0deg)` }))

/**
 * Hero 里只放三笔钱：合同额、已回款、未收 —— 但这三笔必须是**当前项目**的。
 *
 * 历史 bug：这里直接用 data.finance（全公司汇总），于是切到别的项目时
 * 项目名、阶段、日期全变了，三笔钱却纹丝不动，看起来像「详情没刷新」。
 * 现在合同额取项目自身，已回款按 projectId 从 projectFinance 里取。
 */
const projectReceived = computed(() => {
  const p = project.value
  if (!p) return 0
  const hit = data.value?.projectFinance?.find((x) => x.id === p.id)
  return hit?.received ?? 0
})
const heroMoney = computed(() => {
  const p = project.value
  if (!p) return []
  const contract = p.contractAmount ?? 0
  const received = projectReceived.value
  const receivable = Math.max(0, contract - received)
  return [
    { label: '合同额', raw: contract, value: money(contract, true), cls: 'text-ink-1' },
    { label: '已回款', raw: received, value: money(received, true), cls: 'text-ink-1' },
    { label: '未收', raw: receivable, value: money(receivable, true), cls: 'text-warn' },
  ]
})

/** 看不到成本模块的人（一线员工）在 Hero 里改看工期，不看钱 */
const showMoney = computed(() => canView('cost') && heroMoney.value.length > 0)

/** 今天要处理的事：经营预警在前（更急），待办在后，最多 4 条 */
const heroTasks = computed(() => {
  const out: { key: string; title: string; desc: string; to: string; tone: 'risk' | 'warn' | 'accent' }[] = []
  for (const a of alertTiles.value) {
    out.push({ key: 'alert-' + a.key, title: `${a.label} ${a.count}`, desc: a.desc, to: a.to, tone: a.key === 'pay' ? 'risk' : a.key === 'stock' ? 'warn' : 'accent' })
  }
  for (const t of todos.value) {
    out.push({ key: t.id, title: t.title, desc: t.desc ?? '', to: t.route || '/todos', tone: t.priority === 'high' ? 'risk' : 'accent' })
  }
  return out.slice(0, 4)
})

/** 公司级指标带：一行读完，不再铺 4 张等权卡片 */
const companyLine = computed(() => {
  const d = data.value
  const trend = d?.paymentTrend ?? []
  return [
    { label: '在施项目', value: String(d?.stats.building ?? 0), unit: '个', to: '/projects' },
    { label: '待验收', value: String(d?.stats.accepting ?? 0), unit: '个', to: '/acceptance' },
    { label: '延期', value: String(d?.stats.delayed ?? 0), unit: '个', to: '/delays' },
    {
      label: '本月实收',
      value: money(trend.length ? (trend[trend.length - 1]?.actual ?? 0) : 0, true),
      unit: '',
      to: '/contracts',
    },
  ]
})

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

/* 图表区在首屏以下：滚动到附近才挂载 EChart，echarts 大块不再压首屏 */
const { target: chartBox, ready: chartReady } = useInView({ rootMargin: '240px', fallbackMs: 2500 })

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
/* 切换当前项目后重取一次概览：hero 靠本地列表即时刷新，其余卡片也一并跟上最新口径 */
watch(() => app.settings.currentProjectId, () => { retry() })
</script>

<template>
  <div class="page-surface anim-in work-dashboard">
    <PageHeader
      title="工作台概览"
      subtitle="项目进度与今日安排"
      :icon="LayoutDashboard"
    />

    <!-- 本页目录：弱化成一行文字锚点。
         原来做成玻璃胶囊，视觉上像第二套导航，和左侧栏、顶栏抢主次。 -->
    <nav class="jump-links -mt-1 mb-2 flex items-center gap-3 overflow-x-auto no-scrollbar text-[12px]" aria-label="本页目录">
      <span class="shrink-0 text-ink-4">本页</span>
      <button
        v-for="t in TABS" :aria-controls="t.id" :aria-current="activeTab === t.id ? 'location' : undefined"
        :key="t.id"
        type="button"
        class="shrink-0 underline-offset-4 transition-colors duration-200"
        :class="activeTab === t.id ? 'text-ink-1 underline decoration-accent/60' : 'text-ink-4 hover:text-ink-2'"
        @click="jumpTab(t.id)"
      >
        {{ t.label }}
      </button>
    </nav>

    <div v-if="loading" class="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <GlassCard variant="solid" v-for="i in 4" :key="i"><GlassSkeleton :lines="3" /></GlassCard>
    </div>

    <GlassCard variant="solid" v-else-if="error" class="mt-3">
      <div class="flex flex-col items-center gap-3 py-10 text-center">
        <TriangleAlert class="h-8 w-8 text-risk" />
        <p class="text-[13px] text-ink-2">加载失败：{{ error }}</p>
        <GlassButton tone="accent" @click="retry">重新加载</GlassButton>
      </div>
    </GlassCard>

    <template v-else>
      <!-- Hero：这一屏的主角是「当前项目 + 今天要处理的事」 -->
      <section id="sec-overview" class="dash-hero">
        <div class="glass hero-main">
          <div class="mb-2 flex flex-wrap items-center gap-2">
            <div class="lg:hidden"><ProjectSwitcher /></div>
            <GlassBadge :label="statusOpt.label" :tone="statusOpt.tone" />
            <span v-if="project?.code" class="t-num text-ink-3 text-[var(--ds-font-meta)]">{{ project.code }}</span>
          </div>

          <h2 class="hero-title">{{ project?.name ?? '还没有选择项目' }}</h2>
          <p class="hero-sub">
            {{ [project?.customer, project?.address].filter(Boolean).join(' · ') || '从左上角切换项目，或去项目管理新建一个' }}
          </p>

          <div class="hero-figures">
            <div class="hero-ring" :style="ringStyle" :aria-label="`总进度 ${project?.progress ?? 0}%`">
              <span class="hero-ring-in">
                <b class="t-num">{{ Math.round(ringPct) }}</b><i>%</i>
              </span>
            </div>
            <div v-if="showMoney" class="hero-money">
              <button
                v-for="m in heroMoney"
                :key="m.label"
                type="button"
                class="hero-money-item"
                @click="router.push('/contracts')"
              >
                <span class="t-label">{{ m.label }}</span>
                <strong :class="m.cls"><CountUp :value="m.raw" :format="(v) => money(v, true)" :duration="720" /></strong>
              </button>
            </div>
            <div v-else class="hero-money">
              <div class="hero-money-item">
                <span class="t-label">剩余工期</span>
                <strong
                  class="t-num"
                  :class="(remain ?? 0) < 0 ? 'text-risk' : (remain ?? 0) < 15 ? 'text-warn' : 'text-ink-1'"
                >
                  {{ remain === null ? '—' : remain < 0 ? `超期 ${Math.abs(remain)} 天` : `${remain} 天` }}
                </strong>
              </div>
              <div class="hero-money-item">
                <span class="t-label">阶段</span>
                <strong class="text-ink-1">{{ (project?.phases ?? []).length ? `${project!.phases.filter((p) => p.progress >= 100).length}/${project!.phases.length}` : '—' }}</strong>
              </div>
            </div>
          </div>

          <div v-if="showMoney" class="hero-facts">
            <div><span class="t-label">计划开始</span><b class="t-num">{{ fmtDate(project?.startDate) }}</b></div>
            <div><span class="t-label">计划结束</span><b class="t-num" :class="(remain ?? 0) < 0 ? 'text-risk' : ''">{{ fmtDate(project?.endDate) }}</b></div>
            <div>
              <span class="t-label">剩余</span>
              <b class="t-num" :class="(remain ?? 0) < 0 ? 'text-risk' : (remain ?? 0) < 15 ? 'text-warn' : ''">
                {{ remain === null ? '—' : remain < 0 ? `超期 ${Math.abs(remain)} 天` : `${remain} 天` }}
              </b>
            </div>
            <div><span class="t-label">负责人</span><b class="truncate">{{ empName(project?.ownerId) }}</b></div>
          </div>

          <div v-if="(project?.phases ?? []).length" class="hero-phases">
            <div v-for="ph in project?.phases ?? []" :key="ph.id">
              <GlassProgress :value="ph.progress" size="thin" :label="ph.name" show-value />
            </div>
          </div>

          <div class="hero-actions">
            <button
              type="button"
              class="hero-btn hero-btn--primary"
              :disabled="!project"
              @click="project && router.push('/projects/' + project.id)"
            >
              进入项目
              <ArrowRight class="h-3.5 w-3.5" />
            </button>
            <button type="button" class="hero-btn" @click="router.push('/tasks?new=1')">新增任务</button>
            <button v-if="canView('report')" type="button" class="hero-btn" @click="router.push('/reports?new=1')">填日报</button>
            <button v-if="project" type="button" class="hero-btn" @click="router.push('/schedule')">看甘特</button>
          </div>
        </div>

        <aside class="surface hero-side m-stagger">
          <header class="hero-side-head">
            <strong>今天要处理</strong>
            <button v-if="canView('todo')" type="button" @click="router.push('/todos')">全部 {{ todos.length }} →</button>
          </header>
          <button
            v-for="(t, i) in heroTasks"
            :key="t.key"
            type="button"
            class="hero-task"
            :style="{ '--i': i }"
            @click="router.push(t.to)"
          >
            <i class="hero-dot" :class="'is-' + t.tone" />
            <span class="min-w-0 flex-1 text-left">
              <b class="block truncate">{{ t.title }}</b>
              <small class="block truncate">{{ t.desc }}</small>
            </span>
            <ArrowRight class="h-3.5 w-3.5 shrink-0 text-ink-4" />
          </button>
          <p v-if="!heroTasks.length" class="hero-empty">今天没有待处理事项，经营无预警</p>
        </aside>
      </section>

      <!-- 公司级指标带：一行数字，取代原来的 4 张等权卡片 -->
      <div class="company-line m-stagger">
        <button v-for="(c, i) in companyLine" :key="c.label" type="button" :style="{ '--i': i }" @click="router.push(c.to)">
          <span class="t-label">{{ c.label }}</span>
          <strong class="t-num">{{ c.value }}<i v-if="c.unit">{{ c.unit }}</i></strong>
        </button>
      </div>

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


      <!-- 现场执行：一行紧凑事实条。这里不再放大数字卡片——
           一屏出现两套等权 KPI，等于告诉用户「这两块一样重要」，其实不一样。 -->
      <section id="sec-today" class="mt-3 scroll-mt-4">
        <div class="today-strip surface">
          <button
            v-for="c in todayCards"
            :key="c.label"
            type="button"
            class="focus-ring today-cell"
            :class="{ 'is-zero': c.value === 0 }"
            @click="router.push(c.to)"
          >
            <component :is="c.icon" class="h-3.5 w-3.5 shrink-0" :style="{ color: c.value === 0 ? 'var(--color-ink-4)' : c.color }" :stroke-width="2" />
            <span class="t-num today-num">{{ c.value }}</span>
            <span class="today-label">{{ c.label }}</span>
          </button>
        </div>
      </section>

      <!-- 2.5 六区资源总览：财务 / 设备 / 材料 -->
      <section id="sec-finance" class="mt-3 scroll-mt-4 columns-1 gap-3 lg:columns-3 [&>*]:mb-3 [&>*]:break-inside-avoid">
        <GlassCard variant="solid" v-if="canView('cost')" title="财务总览" subtitle="按项目合同额减已录成本，未扣未完工程成本" padding="md">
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
              <p class="t-num mt-1 text-[14px] text-ink-1">{{ money(data?.finance.received ?? 0, true) }}</p>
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

        <GlassCard variant="solid" v-if="canView('device')" title="设备状态" subtitle="全公司设备分布" padding="md">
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
              <p class="t-num mt-1 text-[22px] font-semibold text-ink-1">{{ data?.device.debugged ?? 0 }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[12px] text-ink-3">故障</p>
              <p class="t-num mt-1 text-[22px] font-semibold" :class="(data?.device.faulty ?? 0) > 0 ? 'text-risk' : 'text-ink-2'">
                {{ data?.device.faulty ?? 0 }}
              </p>
            </div>
          </div>
        </GlassCard>

        <GlassCard variant="solid" v-if="canView('material')" title="物料库存" subtitle="库存预警 + 本月消耗" padding="md">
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
                <span class="text-ink-1">{{ money(data?.material.monthOutAmount ?? 0, true) }}</span>
              </p>
            </div>
          </div>
        </GlassCard>
      </section>

      <!-- 2.8 最近单据：采购/出入库/回款混流，比单看合同更贴现场 -->
      <section v-if="recentDocs.length" id="sec-docs" class="mt-3 scroll-mt-4">
        <GlassCard variant="solid" title="最近单据" subtitle="采购、出入库、回款按时间混排" padding="md">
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
                <span class="shrink-0 rounded-full px-2 py-0.5 text-[12px] font-medium" :class="DOC_META[d.type].cls">{{ DOC_META[d.type].label }}</span>
                <span class="t-num shrink-0 text-[12px] text-ink-4">{{ fmtDate(d.date).slice(5) }}</span>
                <span class="min-w-0 flex-1 truncate text-[12px] text-ink-1">{{ d.label }}</span>
                <span class="t-num shrink-0 text-[12px]" :class="d.type === 'pay' ? 'text-ok' : 'text-ink-2'">{{ money(d.amount, true) }}</span>
                <span class="shrink-0 text-[12px] text-ink-4">{{ d.code }}</span>
              </button>
            </li>
          </ul>
        </GlassCard>
      </section>

      <!-- 3. 图表 + 待办 + 日报 -->
      <section id="sec-ops" ref="chartBox" class="mt-3 grid scroll-mt-4 gap-3">
        <div class="grid gap-3 sm:grid-cols-[1.35fr_1fr]">
          <GlassCard variant="solid" title="近 14 天工时趋势" subtitle="全项目人工投入（小时）">
            <EChart v-if="chartReady" :option="trendOption" :height="196" />
            <div v-else class="h-[196px] animate-pulse rounded-[12px] bg-nv-1" />
          </GlassCard>
          <GlassCard variant="solid" title="Top 5 项目进度">
            <div class="flex flex-col gap-2 py-1">
              <div v-for="p in topProjects" :key="p.id" class="flex items-center justify-between text-[12px]">
                <span class="text-ink-1 truncate max-w-[120px]">{{ p.name }}</span>
                <span class="t-num text-ink-2">{{ Math.round(p.progress) }}%</span>
              </div>
              <div v-if="!topProjects.length" class="text-ink-2 text-[12px] py-4 text-center">暂无项目</div>
            </div>
          </GlassCard>
        </div>

        <div v-if="canView('cost') || canView('contract')" class="grid gap-3 sm:grid-cols-[1.35fr_1fr]">
          <GlassCard variant="solid" title="回款：计划 vs 实收" subtitle="近 6 个月，看钱有没有按计划回来">
            <EChart v-if="chartReady && paymentHasData" :option="paymentOption" :height="196" />
            <div v-else-if="!chartReady && paymentHasData" class="h-[196px] animate-pulse rounded-[12px] bg-nv-1" />
            <GlassEmpty v-else compact text="近 6 个月没有回款计划或实收记录" />
          </GlassCard>
          <GlassCard variant="solid" title="项目毛利率 TOP5" subtitle="合同额 − 已录成本">
            <EChart v-if="chartReady && marginRows.length" :option="marginOption" :height="196" />
            <div v-else-if="!chartReady && marginRows.length" class="h-[196px] animate-pulse rounded-[12px] bg-nv-1" />
            <GlassEmpty v-else compact text="暂无项目毛利数据" />
          </GlassCard>
        </div>

      </section>

      <!-- 4. 最近日报 -->
      <section id="sec-reports" class="mt-3 scroll-mt-4">
        <GlassCard variant="solid" title="最近日报" subtitle="现场人员提交的工作记录">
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

<style scoped>
/* ---------------- Hero：一屏一个主角 ---------------- */
.dash-hero {
  display: grid;
  gap: 12px;
  margin-bottom: 12px;
}
@media (min-width: 1024px) {
  .dash-hero {
    grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
  }
}
.hero-main {
  border-radius: 26px;
  padding: 20px;
}
.hero-title {
  font-family: var(--font-display);
  font-size: 22px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: -0.01em;
  color: var(--color-ink-1);
}
.hero-sub {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--color-ink-3);
}

.hero-figures {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-top: 16px;
}
/* 进度环：conic-gradient + 内圈遮罩，比引图表库画个圈便宜得多 */
.hero-ring {
  position: relative;
  display: grid;
  place-items: center;
  width: 78px;
  height: 78px;
  flex-shrink: 0;
  border-radius: 999px;
}
.hero-ring::after {
  content: '';
  position: absolute;
  inset: 7px;
  border-radius: 999px;
  background: var(--color-bg-raise);
}
.hero-ring-in {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: baseline;
  gap: 1px;
}
.hero-ring-in b {
  font-size: 23px;
  font-weight: 600;
  line-height: 1;
  color: var(--color-ink-1);
}
.hero-ring-in i {
  font-style: normal;
  font-size: 12px;
  color: var(--color-ink-3);
}

.hero-money {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  flex: 1;
  min-width: 0;
}
.hero-money-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 6px 8px;
  border-radius: 12px;
  text-align: left;
  transition: background-color 0.18s ease;
}
button.hero-money-item:hover {
  background: var(--color-nv-2);
}
.hero-money-item strong {
  font-size: 19px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.01em;
  /* 手机上三笔钱一字排开，数字折行会变成「50.4 / 万」 */
  white-space: nowrap;
}
@media (max-width: 640px) {
  .hero-money-item strong { font-size: 16px; }
}

.hero-facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 0.5px solid var(--color-glass-line);
}
@media (min-width: 640px) {
  .hero-facts {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.hero-facts > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.hero-facts b {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--color-ink-1);
}

.hero-phases {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 20px;
  margin-top: 14px;
}
@media (min-width: 640px) {
  .hero-phases {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 16px;
}
/* 手机上 4 个动作两两成行，避免 3+1 落单留白 */
@media (max-width: 639px) {
  .hero-phases > *:last-child:nth-child(odd) {
    grid-column: 1 / -1;
  }
  .hero-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .hero-btn {
    justify-content: center;
    height: 38px;
  }
}
.hero-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 34px;
  padding: 0 14px;
  border-radius: 999px;
  font-size: 13px;
  color: var(--color-ink-1);
  background: var(--color-nv-3);
  transition: background-color 0.18s ease, transform 0.18s ease;
}
.hero-btn:hover {
  background: var(--color-nv-4);
}
.hero-btn:active {
  transform: scale(0.97);
}
.hero-btn--primary {
  background: var(--color-accent-solid);
  color: #fff;
}
.hero-btn--primary:hover {
  background: var(--color-accent-solid);
  filter: brightness(1.1);
}
.hero-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* 右侧「今天要处理」：实底，不抢主角的玻璃质感 */
.hero-side {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-radius: 26px;
  padding: 18px;
}
.hero-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.hero-side-head strong {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-ink-1);
}
.hero-side-head button {
  font-size: 12px;
  color: var(--color-accent);
}
.hero-task {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 8px;
  border-radius: 12px;
  text-align: left;
  transition: background-color 0.18s ease;
}
.hero-task:hover {
  background: var(--color-nv-2);
}
.hero-task b {
  font-size: 13px;
  font-weight: 500;
  color: var(--color-ink-1);
}
.hero-task small {
  font-size: 12px;
  color: var(--color-ink-3);
}
.hero-dot {
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  border-radius: 999px;
  background: var(--color-idle);
}
.hero-dot.is-risk {
  background: var(--color-risk);
}
.hero-dot.is-warn {
  background: var(--color-warn);
}
.hero-dot.is-accent {
  background: var(--color-accent);
}
.hero-empty {
  padding: 18px 6px;
  font-size: 12.5px;
  color: var(--color-ink-3);
}

/* ---------------- 公司级指标带 ---------------- */
/* 今日事实条：6 格一行，值在前标签在后，读起来像一句话 */
.today-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-radius: 16px;
  overflow: hidden;
}
@media (min-width: 900px) {
  .today-strip { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
.today-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 12px 10px;
  border-right: 0.5px solid var(--color-glass-line);
  text-align: left;
  transition: background-color 0.16s ease;
}
.today-cell:nth-child(3n) { border-right: 0; }
@media (min-width: 900px) {
  .today-cell:nth-child(3n) { border-right: 0.5px solid var(--color-glass-line); }
  .today-cell:last-child { border-right: 0; }
}
.today-cell:hover { background: var(--color-nv-2); }
.today-num {
  font-size: 17px;
  font-weight: 600;
  color: var(--color-ink-1);
}
.today-cell.is-zero .today-num { color: var(--color-ink-4); font-weight: 500; }
.today-label {
  min-width: 0;
  font-size: 12px;
  color: var(--color-ink-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.company-line {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1px;
  margin-bottom: 12px;
  overflow: hidden;
  border: 0.5px solid var(--color-glass-line);
  border-radius: 16px;
  background: var(--color-nv-line);
}
@media (min-width: 640px) {
  .company-line {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.company-line button {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  padding: 12px 14px;
  background: var(--color-bg-raise);
  text-align: left;
  transition: background-color 0.18s ease;
}
.company-line button:hover {
  background: var(--color-nv-1);
}
.company-line strong {
  font-size: 20px;
  font-weight: 600;
  line-height: 1.15;
  color: var(--color-ink-1);
}
.company-line i {
  margin-left: 2px;
  font-style: normal;
  font-size: 12px;
  font-weight: 400;
  color: var(--color-ink-3);
}
</style>
