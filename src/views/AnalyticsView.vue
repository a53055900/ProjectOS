<script setup lang="ts">
/** 数据分析：六个 ECharts 图表，玻璃风格（配色随深浅主题） */
import { computed, onMounted, ref, watch } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassTable from '@/components/glass/GlassTable.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import EChart from '@/components/charts/EChart.vue'
import type { AnyRows } from '@/types'
import {
  companyOverview,
  byProject,
  byTime,
  byEmployee,
  byManager,
  byCustomer,
  bySupplier,
  type TimeGrain,
} from '@/metrics/company'
import {
  projectStats,
  hoursTrend,
  workRanking,
  profitRanking,
  materialOverview,
  deviceStats as deviceStatsOf,
  type ChartProjectStat,
} from '@/metrics/charts'
import { COST_CATEGORY, DEVICE_STATUS, TONE_COLOR, labelOf, colorOf } from '@/constants'
import { useChartTheme } from '@/composables/useChartTheme'
import { useLoad } from '@/composables/useLoad'
import { useAutomationEvents } from '@/composables/useAutomationEvents'
import { loadBiDataset } from '@/composables/useBiDataset'
import { useBiFilterStore } from '@/stores/biFilter'
import type { TicketStatus } from '@/models'
import BiFilterPanel from '@/components/bi/BiFilterPanel.vue'

const chartTheme = useChartTheme()

/** 被「数据中心」以页签形式嵌入时，页头由外壳提供 */
const props = withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })
void props
const PALETTE = [TONE_COLOR.accent, TONE_COLOR.violet, TONE_COLOR.teal, TONE_COLOR.warn, TONE_COLOR.pink, TONE_COLOR.indigo, TONE_COLOR.ok]

const stats = ref<ChartProjectStat | null>(null)
const trend = ref<{ date: string; hours: number }[]>([])
const workers = ref<{ id: string; name: string; hours: number; cost: number; department: string; avatarHue: number }[]>([])
const ranking = ref<{ id: string; name: string; income: number; cost: number; profit: number; margin: number }[]>([])
const material = ref<{ sku: number; quantity: number; value: number; low: number; byCategory: { name: string; value: number }[] } | null>(null)
const deviceStats = ref<{ total: number; byStatus: Record<string, number>; value: number; fault: number } | null>(null)

/* ---------------- 多维分析（P1-9 时间维度 / P1-10 业务维度） ---------------- */
const DIMENSIONS = [
  { value: 'project', label: '按项目' },
  { value: 'time', label: '按时间' },
  { value: 'employee', label: '按人员' },
  { value: 'manager', label: '按项目经理' },
  { value: 'customer', label: '按客户' },
  { value: 'supplier', label: '按供应商' },
] as const
type Dim = (typeof DIMENSIONS)[number]['value']

const dim = ref<Dim>('project')
const grain = ref<TimeGrain>('month')
const overview = ref<Awaited<ReturnType<typeof companyOverview>> | null>(null)
const dimRows = ref<Record<string, unknown>[]>([])
const dimLoading = ref(false)
const bi = useBiFilterStore()

const GRAINS: { value: TimeGrain; label: string }[] = [
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
  { value: 'quarter', label: '季' },
  { value: 'year', label: '年' },
]

async function buildScope() {
  return loadBiDataset(bi.filter)
}

async function loadDim() {
  dimLoading.value = true
  const scope = await buildScope()
  switch (dim.value) {
    case 'project':
      dimRows.value = (await byProject(scope)) as unknown as AnyRows
      break
    case 'time':
      dimRows.value = (await byTime(grain.value, scope)) as unknown as AnyRows
      break
    case 'employee':
      dimRows.value = (await byEmployee(scope)) as unknown as AnyRows
      break
    case 'manager':
      dimRows.value = (await byManager(scope)) as unknown as AnyRows
      break
    case 'customer':
      dimRows.value = (await byCustomer(scope)) as unknown as AnyRows
      break
    case 'supplier':
      dimRows.value = (await bySupplier(scope)) as unknown as AnyRows
      break
  }
  dimLoading.value = false
}

const dimColumns = computed(() => {
  switch (dim.value) {
    case 'project':
      /* 列宽按内容给：默认平均 122px 会把「客户」挤成省略号、把金额列切一半 */
      return [
        { key: 'name', label: '项目', width: '176' },
        { key: 'managerName', label: '负责人', width: '84' },
        { key: 'customer', label: '客户', width: '124' },
        { key: 'contractAmount', label: '合同额', align: 'right' as const, width: '92' },
        { key: 'actualCost', label: '实际成本', align: 'right' as const, width: '92' },
        { key: 'profit', label: '利润', align: 'right' as const, width: '92' },
        { key: 'margin', label: '毛利率', align: 'right' as const, width: '72' },
        { key: 'progress', label: '进度', align: 'right' as const, width: '64' },
        { key: 'hours', label: '工时', align: 'right' as const, width: '60' },
        { key: 'health', label: '健康度', align: 'right' as const, width: '80' },
      ]
    case 'time':
      return [
        { key: 'key', label: '期间' },
        { key: 'reports', label: '日报数', align: 'right' as const },
        { key: 'hours', label: '工时', align: 'right' as const },
        { key: 'laborCost', label: '人工成本', align: 'right' as const },
        { key: 'cost', label: '总成本', align: 'right' as const },
        { key: 'income', label: '回款', align: 'right' as const },
      ]
    case 'employee':
      return [
        { key: 'name', label: '姓名' },
        { key: 'department', label: '部门' },
        { key: 'hours', label: '工时', align: 'right' as const },
        { key: 'laborCost', label: '人工成本', align: 'right' as const },
        { key: 'reportCount', label: '日报数', align: 'right' as const },
        { key: 'projectCount', label: '参与项目', align: 'right' as const },
      ]
    case 'manager':
      return [
        { key: 'name', label: '项目经理' },
        { key: 'projectCount', label: '项目数', align: 'right' as const },
        { key: 'delayedCount', label: '延期', align: 'right' as const },
        { key: 'contractAmount', label: '合同额', align: 'right' as const },
        { key: 'actualCost', label: '成本', align: 'right' as const },
        { key: 'profit', label: '利润', align: 'right' as const },
        { key: 'margin', label: '毛利率', align: 'right' as const },
        { key: 'avgProgress', label: '平均进度', align: 'right' as const },
      ]
    case 'customer':
      return [
        { key: 'name', label: '客户' },
        { key: 'projectCount', label: '项目数', align: 'right' as const },
        { key: 'contractAmount', label: '合同额', align: 'right' as const },
        { key: 'received', label: '已回款', align: 'right' as const },
        { key: 'outstanding', label: '未回款', align: 'right' as const },
      ]
    default:
      return [
        { key: 'name', label: '供应商' },
        { key: 'orderCount', label: '采购单数', align: 'right' as const },
        { key: 'orderAmount', label: '采购金额', align: 'right' as const },
        { key: 'receivedAmount', label: '已到货金额', align: 'right' as const },
        { key: 'projectCount', label: '覆盖项目', align: 'right' as const },
      ]
  }
})

const dimRowKey = computed(() => (dim.value === 'time' || dim.value === 'customer' ? 'key' : dim.value === 'project' ? 'name' : 'id'))

/** 金额 / 百分比格式化：报表里所有数字都从业务数据算出来，不人工填 */
function cell(v: unknown, key: string): string {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v !== 'number') return String(v)
  if (key === 'margin' || key === 'progress' || key === 'avgProgress') return `${v}%`
  if (key.toLowerCase().includes('amount') || key.toLowerCase().includes('cost') || key === 'profit' || key === 'received' || key === 'outstanding' || key === 'laborCost' || key === 'income') {
    return v >= 10000 ? `¥${(v / 10000).toFixed(1)}万` : `¥${v.toLocaleString()}`
  }
  return String(v)
}

const statusOption = ref<any>(null)
const trendOption = ref<any>(null)
const workerOption = ref<any>(null)
const profitOption = ref<any>(null)
const materialOption = ref<any>(null)
const deviceOption = ref<any>(null)
const costOption = ref<any>(null)

/** 每张图自动生成的一句结论 —— 图只负责给形状，结论必须落在文字上 */
const verdict = ref<Record<string, string>>({})

/* 非有限数一律显示「—」：脏数据不该以 ¥NaN 的形式出现在结论句里 */
const yuan = (v: number) => (!Number.isFinite(v) ? '—' : v >= 10000 ? `¥${(v / 10000).toFixed(1)}万` : `¥${Math.round(v).toLocaleString()}`)
const pctOf = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0)

function baseGrid(right = 56) {
  return { left: 8, right, top: 12, bottom: 4, containLabel: true }
}

/**
 * 横向条形图统一构造：分类名长（项目名、材料分类）时比饼图好读得多，
 * 饼图只在「占比加起来必须是 100%」的场合才该用，这里全是「谁多谁少」。
 */
function hBarOption(rows: { name: string; value: number; color?: string }[], fmt: (v: number) => string, barWidth = '52%') {
  const list = [...rows].filter((r) => r.value > 0).sort((a, b) => b.value - a.value)
  return {
    grid: baseGrid(72),
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: fmt },
    xAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: chartTheme.value.line } },
      axisLabel: { color: chartTheme.value.textDim, fontSize: 10, formatter: fmt },
    },
    yAxis: {
      type: 'category',
      inverse: true,
      data: list.map((r) => r.name),
      axisLine: { lineStyle: { color: chartTheme.value.line } },
      axisTick: { show: false },
      axisLabel: { color: chartTheme.value.text, fontSize: 11, width: 96, overflow: 'truncate' },
    },
    series: [
      {
        type: 'bar',
        barWidth,
        data: list.map((r) => ({
          value: r.value,
          itemStyle: { color: r.color ?? TONE_COLOR.accent, borderRadius: [0, 6, 6, 0] },
        })),
        label: {
          show: true,
          position: 'right',
          color: chartTheme.value.textDim,
          fontSize: 10,
          formatter: (p: { value: number }) => fmt(p.value),
        },
      },
    ],
  }
}

const { error, retry } = useLoad(async () => {
  const scope = await buildScope()
  // 二次质检修复：所有图表指标均来自筛选后的数据集，而非全量 service
  stats.value = projectStats(scope.projects)
  trend.value = hoursTrend(scope.reports, 14)
  workers.value = workRanking(scope.employees, scope.reports, 10)
  ranking.value = profitRanking(scope.projects, scope.costs)
  material.value = materialOverview(scope.materials)
  deviceStats.value = deviceStatsOf(scope.devices)
  overview.value = await companyOverview(scope)
  buildOptions()
  await loadDim()
})

onMounted(retry)
useAutomationEvents(() => retry())
watch(dim, loadDim)
watch(grain, () => dim.value === 'time' && loadDim())
watch(() => bi.filter, () => { retry() }, { deep: true })

/** 构建全部图表配置；主题切换时重新构建，以刷新配色 */
function buildOptions() {
  const s = stats.value
  const t = trend.value
  const w = workers.value
  const r = ranking.value
  const m = material.value
  const d = deviceStats.value
  if (!s || !t || !w || !r || !m || !d) return
  const v: Record<string, string> = {}

  /* ---- 项目状态：4 个分类比较数量，条形比环形快 ---- */
  const statusRows = [
    { name: '施工中', value: s.building, color: TONE_COLOR.accent },
    { name: '待验收', value: s.accepting, color: TONE_COLOR.violet },
    { name: '筹备中', value: s.planning, color: TONE_COLOR.idle },
    { name: '已验收', value: s.completed, color: TONE_COLOR.ok },
  ].filter((x) => x.value > 0)
  statusOption.value = hBarOption(statusRows, (x) => `${x} 个`, '46%')
  v.status = s.total
    ? `共 ${s.total} 个项目，施工中 ${s.building} 个、待验收 ${s.accepting} 个${s.delayed ? `；延期 ${s.delayed} 个需要盯` : '；暂无延期'}`
    : '当前筛选下没有项目'

  /* ---- 工时趋势：实际 + 7 日移动均值，两条线才看得出「今天比平时多还是少」 ---- */
  const hours = t.map((x) => x.hours)
  const ma7 = hours.map((_, i) => {
    const win = hours.slice(Math.max(0, i - 6), i + 1)
    return Math.round((win.reduce((a, b) => a + b, 0) / win.length) * 10) / 10
  })
  const totalHours = hours.reduce((a, b) => a + b, 0)
  const maxIdx = hours.indexOf(Math.max(...hours, 0))
  const avg = hours.length ? totalHours / hours.length : 0
  const last3 = hours.slice(-3).reduce((a, b) => a + b, 0)
  const prev3 = hours.slice(-6, -3).reduce((a, b) => a + b, 0)
  if (totalHours > 0) {
    const dir = last3 > prev3 ? '抬升' : last3 < prev3 ? '回落' : '持平'
    const peak = maxIdx >= 0 && hours[maxIdx] ? `，最高 ${hours[maxIdx]} 小时（${t[maxIdx]?.date.slice(5)}）` : ''
    v.trend = `近 ${hours.length} 天共 ${Math.round(totalHours)} 小时，日均 ${Math.round(avg)} 小时${peak}；最近 3 天较前 3 天${dir}`
  } else {
    v.trend = `近 ${hours.length} 天没有日报工时，先把日报补上这张图才有意义`
  }

  trendOption.value = {
    grid: baseGrid(16),
    tooltip: { trigger: 'axis' },
    legend: {
      right: 0,
      top: 0,
      itemWidth: 8,
      itemHeight: 8,
      textStyle: { color: chartTheme.value.textDim, fontSize: 10 },
    },
    xAxis: {
      type: 'category',
      data: t.map((x) => x.date.slice(5)),
      axisLine: { lineStyle: { color: chartTheme.value.line } },
      axisTick: { show: false },
      axisLabel: { color: chartTheme.value.textDim, fontSize: 10, interval: 1 },
    },
    yAxis: { type: 'value', splitLine: { lineStyle: { color: chartTheme.value.line } }, axisLabel: { color: chartTheme.value.textDim, fontSize: 10 } },
    series: [
      {
        name: '实际工时',
        type: 'line',
        smooth: true,
        symbol: 'none',
        data: hours,
        lineStyle: { width: 2, color: TONE_COLOR.accent },
        itemStyle: { color: TONE_COLOR.accent },
        areaStyle: {
          color: {
            type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [{ offset: 0, color: 'rgba(10,132,255,0.28)' }, { offset: 1, color: 'rgba(10,132,255,0)' }],
          },
        },
      },
      {
        name: '7 日均值',
        type: 'line',
        smooth: true,
        symbol: 'none',
        data: ma7,
        lineStyle: { width: 1.5, type: 'dashed', color: TONE_COLOR.violet },
        itemStyle: { color: TONE_COLOR.violet },
      },
    ],
  }

  /* ---- 人员工时排行 ---- */
  workerOption.value = hBarOption(
    w.map((x) => ({ name: x.name, value: x.hours, color: TONE_COLOR.teal })),
    (x) => `${Math.round(x)}h`,
  )
  const wSum = w.reduce((a, x) => a + x.hours, 0)
  const top3 = w.slice(0, 3).reduce((a, x) => a + x.hours, 0)
  v.worker = w[0] && w[0].hours > 0
    ? `${w[0].name} 以 ${Math.round(w[0].hours)} 小时居首，前 3 名占全部工时的 ${pctOf(top3, wSum)}%`
    : '当前筛选下没有工时记录'

  /* ---- 项目利润排行：横向条形，金额直接标在条尾 ---- */
  profitOption.value = hBarOption(
    r.map((x) => ({ name: x.name, value: x.profit, color: x.profit >= 0 ? TONE_COLOR.ok : TONE_COLOR.risk })),
    (x) => yuan(x),
    '48%',
  )
  const losers = r.filter((x) => x.profit < 0)
  const best = [...r].sort((a, b) => b.profit - a.profit)[0]
  v.profit = best
    ? `${best.name} 利润最高（${yuan(best.profit)}，毛利率 ${best.margin}%）${losers.length ? `；${losers.length} 个项目亏损，先看这几条红条` : '；没有亏损项目'}`
    : '暂无利润数据'

  /* ---- 成本构成：钱花在哪，用条形排大小 ---- */
  const byCat = (overview.value?.cost.byCategory ?? {}) as Record<string, number>
  costOption.value = hBarOption(
    Object.entries(byCat).map(([k, val]) => ({
      name: labelOf(COST_CATEGORY, k),
      value: val,
      color: colorOf(COST_CATEGORY, k) || TONE_COLOR.accent,
    })),
    (x) => yuan(x),
  )
  const costEntries = Object.entries(byCat).sort((a, b) => b[1] - a[1])
  const costTotal = costEntries.reduce((a, [, val]) => a + val, 0)
  v.cost = costEntries.length && costTotal > 0
    ? `总成本 ${yuan(costTotal)}，最大一项是${labelOf(COST_CATEGORY, costEntries[0]![0])}占 ${pctOf(costEntries[0]![1], costTotal)}%${costEntries[1] ? `，其次${labelOf(COST_CATEGORY, costEntries[1]![0])}占 ${pctOf(costEntries[1]![1], costTotal)}%` : ''}`
    : '还没有录成本，利润数字暂时不可信'

  /* ---- 材料库存价值 ---- */
  materialOption.value = hBarOption(
    (m.byCategory || []).map((c, i) => ({ name: c.name, value: c.value, color: PALETTE[i % PALETTE.length] })),
    (x) => yuan(x),
  )
  const matSorted = [...(m.byCategory || [])].sort((a, b) => b.value - a.value)
  v.material = matSorted.length
    ? `库存总值 ${yuan(m.value)}，${matSorted[0]!.name}占比最高（${pctOf(matSorted[0]!.value, m.value)}%）${m.low ? `；${m.low} 项低于安全库存` : ''}`
    : '还没有材料入库记录'

  /* ---- 设备状态 ---- */
  const devRows = Object.entries(d.byStatus || {}).map(([k, val]) => ({
    name: labelOf(DEVICE_STATUS, k as TicketStatus),
    value: val,
    color: colorOf(DEVICE_STATUS, k as TicketStatus) || TONE_COLOR.idle,
  }))
  deviceOption.value = hBarOption(devRows, (x) => `${x} 台`, '44%')
  v.device = d.total
    ? `共 ${d.total} 台设备，在册资产 ${yuan(d.value)}${d.fault ? `；故障 ${d.fault} 台待处理` : '；无故障设备'}`
    : '还没有设备登记'

  verdict.value = v
}

// 主题切换后重建配置，保证图表配色与当前主题一致
watch(chartTheme, buildOptions, { deep: true })
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader v-if="!embedded" title="数据分析" subtitle="项目 · 工时 · 成本 · 物资多维分析" />

    <BiFilterPanel class="mb-3" />

    <GlassCard variant="solid" v-if="error" class="mb-3">
      <div class="flex flex-col items-center gap-3 py-8 text-center">
        <p class="text-[13px] text-ink-2">报表加载失败：{{ error }}</p>
        <GlassButton tone="accent" @click="retry">重新加载</GlassButton>
      </div>
    </GlassCard>

    <!-- 管理层总览：全部由项目数据自动汇总 -->
    <GlassCard variant="solid" v-if="overview" padding="lg" class="mb-3">
      <h3 class="mb-3 text-[14px] font-medium text-ink-1">公司项目总览（自动汇总）</h3>
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[12px] text-ink-3">项目总数</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-ink-1">{{ overview.project.total }}</p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[12px] text-ink-3">在建 / 延期</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-ink-1">
            {{ overview.project.building }} / <span class="text-warn">{{ overview.project.delayed }}</span>
          </p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[12px] text-ink-3">合同总额</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-accent">{{ cell(overview.amount.contract, 'amount') }}</p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[12px] text-ink-3">已回款 / 未回款</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-ink-1">
            {{ cell(overview.amount.received, 'amount') }} /
            <span class="text-warn">{{ cell(overview.amount.outstanding, 'amount') }}</span>
          </p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[12px] text-ink-3">总成本</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-warn">{{ cell(overview.cost.total, 'cost') }}</p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[12px] text-ink-3">预计利润 / 利润率</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold" :class="overview.profit.forecast >= 0 ? 'text-ok' : 'text-risk'">
            {{ cell(overview.profit.forecast, 'profit') }} · {{ overview.profit.margin }}%
          </p>
        </div>
      </div>
      <p class="mt-2.5 text-[12px] text-ink-4">
        累计工时 {{ overview.hours.total }} 小时 · 本月 {{ overview.hours.month }} 小时 · 风险项目
        {{ overview.project.risk }} 个
      </p>
    </GlassCard>

    <!-- 多维分析 -->
    <GlassCard variant="solid" padding="lg" class="mb-3">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2.5">
        <h3 class="text-[14px] font-medium text-ink-1">多维分析</h3>
        <div class="flex flex-wrap items-center gap-1.5">
          <button
            v-for="d in DIMENSIONS"
            :key="d.value"
            class="rounded-full border px-3 py-1 text-[12px] transition-colors"
            :class="dim === d.value ? 'border-accent/60 bg-accent/16 text-accent' : 'border-glass-line bg-nv-2 text-ink-3 hover:text-ink-2'"
            @click="dim = d.value"
          >
            {{ d.label }}
          </button>
          <GlassInput
            v-if="dim === 'time'"
            :model-value="grain"
            :options="GRAINS"
            class="w-[92px]"
            @update:model-value="grain = $event as TimeGrain"
          />
        </div>
      </div>

      <GlassTable :columns="dimColumns" :rows="dimRows" :loading="dimLoading" :row-key="dimRowKey" empty-text="暂无数据">
        <template #row="{ row }">
          <td
            v-for="c in dimColumns"
            :key="c.key"
            class="px-4 py-3 text-ink-2"
            :class="c.align === 'right' ? 'text-right' : ''"
          >
            {{ cell(row[c.key], c.key) }}
          </td>
        </template>
      </GlassTable>
    </GlassCard>

    <div class="grid gap-3 lg:grid-cols-2">
      <GlassCard variant="solid" title="成本构成" subtitle="按类别看钱花在哪，条越长占比越大" class="flex h-[300px] flex-col">
        <div class="min-h-0 flex-1"><EChart :option="costOption" height="100%" /></div>
        <p v-if="verdict.cost" class="chart-verdict">{{ verdict.cost }}</p>
      </GlassCard>

      <GlassCard variant="solid" title="近 14 天工时趋势" subtitle="实线实际 · 虚线 7 日均值" class="flex h-[300px] flex-col">
        <div class="min-h-0 flex-1"><EChart :option="trendOption" height="100%" /></div>
        <p v-if="verdict.trend" class="chart-verdict">{{ verdict.trend }}</p>
      </GlassCard>

      <GlassCard variant="solid" title="项目状态分布" subtitle="延期单独计数，不混进在建" class="flex h-[300px] flex-col">
        <div class="min-h-0 flex-1"><EChart :option="statusOption" height="100%" /></div>
        <p v-if="verdict.status" class="chart-verdict">{{ verdict.status }}</p>
      </GlassCard>

      <GlassCard variant="solid" title="项目利润排行" subtitle="合同额 − 已录成本 · 绿=盈利 红=亏损" class="flex h-[300px] flex-col">
        <div class="min-h-0 flex-1"><EChart :option="profitOption" height="100%" /></div>
        <p v-if="verdict.profit" class="chart-verdict">{{ verdict.profit }}</p>
      </GlassCard>

      <GlassCard variant="solid" title="人员工时排行" subtitle="前 10 名，按小时数" class="flex h-[300px] flex-col">
        <div class="min-h-0 flex-1"><EChart :option="workerOption" height="100%" /></div>
        <p v-if="verdict.worker" class="chart-verdict">{{ verdict.worker }}</p>
      </GlassCard>

      <GlassCard variant="solid" title="材料库存价值" subtitle="按分类的库存金额" class="flex h-[300px] flex-col">
        <div class="min-h-0 flex-1"><EChart :option="materialOption" height="100%" /></div>
        <p v-if="verdict.material" class="chart-verdict">{{ verdict.material }}</p>
      </GlassCard>

      <GlassCard variant="solid" title="设备状态分布" subtitle="按在册状态统计台数" class="flex h-[300px] flex-col">
        <div class="min-h-0 flex-1"><EChart :option="deviceOption" height="100%" /></div>
        <p v-if="verdict.device" class="chart-verdict">{{ verdict.device }}</p>
      </GlassCard>
    </div>
  </div>
</template>

<style scoped>
/* 图下方的一句结论：比在图上堆标签更省地方，也更像人在跟你说话 */
.chart-verdict {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 0.5px solid var(--color-glass-line);
  font-size: 12px;
  line-height: 1.5;
  color: var(--color-ink-2);
}
</style>
