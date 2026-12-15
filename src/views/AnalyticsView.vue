<script setup lang="ts">
/** 报表中心：六个 ECharts 图表，玻璃风格（配色随深浅主题） */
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
import { DEVICE_STATUS, TONE_COLOR, labelOf, colorOf } from '@/constants'
import { useChartTheme } from '@/composables/useChartTheme'
import { useLoad } from '@/composables/useLoad'
import { useAutomationEvents } from '@/composables/useAutomationEvents'
import { loadBiDataset } from '@/composables/useBiDataset'
import { useBiFilterStore } from '@/stores/biFilter'
import type { TicketStatus } from '@/models'
import BiFilterPanel from '@/components/bi/BiFilterPanel.vue'

const chartTheme = useChartTheme()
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
      return [
        { key: 'name', label: '项目' },
        { key: 'managerName', label: '负责人' },
        { key: 'customer', label: '客户' },
        { key: 'contractAmount', label: '合同额', align: 'right' as const },
        { key: 'actualCost', label: '实际成本', align: 'right' as const },
        { key: 'profit', label: '利润', align: 'right' as const },
        { key: 'margin', label: '毛利率', align: 'right' as const },
        { key: 'progress', label: '进度', align: 'right' as const },
        { key: 'hours', label: '工时', align: 'right' as const },
        { key: 'health', label: '健康度', align: 'right' as const },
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

function baseGrid() {
  return { left: 8, right: 16, top: 24, bottom: 8, containLabel: true }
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

  statusOption.value = {
    tooltip: { trigger: 'item' },
    legend: { bottom: 0, itemWidth: 8, itemHeight: 8, textStyle: { color: chartTheme.value.legend, fontSize: 11 } },
    series: [
      {
        type: 'pie',
        radius: ['45%', '70%'],
        center: ['50%', '44%'],
        avoidLabelOverlap: false,
        itemStyle: { borderColor: chartTheme.value.pieBorder, borderWidth: 3, borderRadius: 6 },
        label: { show: false },
        data: [
          { value: s.building, name: '施工中', itemStyle: { color: TONE_COLOR.accent } },
          { value: s.accepting, name: '待验收', itemStyle: { color: TONE_COLOR.violet } },
          { value: s.planning, name: '筹备中', itemStyle: { color: TONE_COLOR.idle } },
          { value: s.completed, name: '已验收', itemStyle: { color: TONE_COLOR.ok } },
        ],
      },
    ],
  }

  trendOption.value = {
    grid: baseGrid(),
    tooltip: { trigger: 'axis' },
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
        type: 'line',
        smooth: true,
        symbol: 'none',
        data: t.map((x) => x.hours),
        lineStyle: { width: 2, color: TONE_COLOR.accent, shadowColor: 'rgba(10,132,255,0.5)', shadowBlur: 12 },
        areaStyle: {
          color: {
            type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [{ offset: 0, color: 'rgba(10,132,255,0.34)' }, { offset: 1, color: 'rgba(10,132,255,0)' }],
          },
        },
      },
    ],
  }

  const top = [...w].reverse()
  workerOption.value = {
    grid: baseGrid(),
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: { type: 'value', splitLine: { lineStyle: { color: chartTheme.value.line } }, axisLabel: { color: chartTheme.value.textDim, fontSize: 10 } },
    yAxis: {
      type: 'category',
      data: top.map((x) => x.name),
      axisLine: { lineStyle: { color: chartTheme.value.line } },
      axisTick: { show: false },
      axisLabel: { color: chartTheme.value.text, fontSize: 11 },
    },
    series: [
      {
        type: 'bar',
        data: top.map((x) => x.hours),
        barWidth: '52%',
        itemStyle: { color: TONE_COLOR.teal, borderRadius: [0, 6, 6, 0] },
      },
    ],
  }

  profitOption.value = {
    grid: baseGrid(),
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `¥${v.toLocaleString()}` },
    xAxis: {
      type: 'category',
      data: r.map((x) => x.name),
      axisLine: { lineStyle: { color: chartTheme.value.line } },
      axisTick: { show: false },
      axisLabel: { color: chartTheme.value.textDim, fontSize: 10, interval: 0, rotate: 24 },
    },
    yAxis: { type: 'value', splitLine: { lineStyle: { color: chartTheme.value.line } }, axisLabel: { color: chartTheme.value.textDim, fontSize: 10 } },
    series: [
      {
        type: 'bar',
        barWidth: '46%',
        data: r.map((x) => ({ value: x.profit, itemStyle: { color: x.profit >= 0 ? '#30D158' : '#FF453A', borderRadius: 6 } })),
      },
    ],
  }

  materialOption.value = {
    tooltip: { trigger: 'item', valueFormatter: (v: number) => `¥${v.toLocaleString()}` },
    legend: { bottom: 0, itemWidth: 8, itemHeight: 8, textStyle: { color: chartTheme.value.legend, fontSize: 11 } },
    series: [
      {
        type: 'pie',
        radius: ['45%', '70%'],
        center: ['50%', '44%'],
        itemStyle: { borderColor: chartTheme.value.pieBorder, borderWidth: 3, borderRadius: 6 },
        label: { show: false },
        data: (m.byCategory || []).map((c, i) => ({ value: c.value, name: c.name, itemStyle: { color: PALETTE[i % PALETTE.length] } })),
      },
    ],
  }

  const devData = Object.entries(d.byStatus || {}).map(([k, v]) => ({
    value: v,
    name: labelOf(DEVICE_STATUS, k as TicketStatus),
    itemStyle: { color: colorOf(DEVICE_STATUS, k as TicketStatus) || TONE_COLOR.idle },
  }))
  deviceOption.value = {
    tooltip: { trigger: 'item' },
    legend: { bottom: 0, itemWidth: 8, itemHeight: 8, textStyle: { color: chartTheme.value.legend, fontSize: 11 } },
    series: [
      {
        type: 'pie',
        radius: ['45%', '70%'],
        center: ['50%', '44%'],
        itemStyle: { borderColor: chartTheme.value.pieBorder, borderWidth: 3, borderRadius: 6 },
        label: { show: false },
        data: devData,
      },
    ],
  }
}

// 主题切换后重建配置，保证图表配色与当前主题一致
watch(chartTheme, buildOptions, { deep: true })
</script>

<template>
  <div>
    <BiFilterPanel class="mb-3" />
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 pb-6 sm:px-1">
    <PageHeader title="报表中心" subtitle="项目 · 工时 · 成本 · 物资多维分析" />

    <GlassCard v-if="error" class="mb-3">
      <div class="flex flex-col items-center gap-3 py-8 text-center">
        <p class="text-[13px] text-ink-2">报表加载失败：{{ error }}</p>
        <GlassButton tone="accent" @click="retry">重新加载</GlassButton>
      </div>
    </GlassCard>

    <!-- 管理层总览：全部由项目数据自动汇总 -->
    <GlassCard v-if="overview" padding="lg" class="mb-3">
      <h3 class="mb-3 text-[14px] font-medium text-ink-1">公司项目总览（自动汇总）</h3>
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[11px] text-ink-3">项目总数</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-ink-1">{{ overview.project.total }}</p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[11px] text-ink-3">在建 / 延期</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-ink-1">
            {{ overview.project.building }} / <span class="text-warn">{{ overview.project.delayed }}</span>
          </p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[11px] text-ink-3">合同总额</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-accent">{{ cell(overview.amount.contract, 'amount') }}</p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[11px] text-ink-3">已回款 / 未回款</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-ink-1">
            {{ cell(overview.amount.received, 'amount') }} /
            <span class="text-warn">{{ cell(overview.amount.outstanding, 'amount') }}</span>
          </p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[11px] text-ink-3">总成本</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-warn">{{ cell(overview.cost.total, 'cost') }}</p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[11px] text-ink-3">预计利润 / 利润率</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold" :class="overview.profit.forecast >= 0 ? 'text-ok' : 'text-risk'">
            {{ cell(overview.profit.forecast, 'profit') }} · {{ overview.profit.margin }}%
          </p>
        </div>
      </div>
      <p class="mt-2.5 text-[11.5px] text-ink-4">
        累计工时 {{ overview.hours.total }} 小时 · 本月 {{ overview.hours.month }} 小时 · 风险项目
        {{ overview.project.risk }} 个
      </p>
    </GlassCard>

    <!-- 多维分析 -->
    <GlassCard padding="lg" class="mb-3">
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
      <GlassCard title="项目状态分布" class="h-[300px] flex flex-col">
        <div class="min-h-0 flex-1"><EChart :option="statusOption" height="100%" /></div>
      </GlassCard>

      <GlassCard title="近 14 天工时趋势" class="h-[300px] flex flex-col">
        <div class="min-h-0 flex-1"><EChart :option="trendOption" height="100%" /></div>
      </GlassCard>

      <GlassCard title="人员工时排行" class="h-[300px] flex flex-col">
        <div class="min-h-0 flex-1"><EChart :option="workerOption" height="100%" /></div>
      </GlassCard>

      <GlassCard title="项目利润排行" subtitle="正值盈利 / 负值亏损" class="h-[300px] flex flex-col">
        <div class="min-h-0 flex-1"><EChart :option="profitOption" height="100%" /></div>
      </GlassCard>

      <GlassCard title="材料库存价值构成" class="h-[300px] flex flex-col">
        <div class="min-h-0 flex-1"><EChart :option="materialOption" height="100%" /></div>
      </GlassCard>

      <GlassCard title="设备状态分布" class="h-[300px] flex flex-col">
        <div class="min-h-0 flex-1"><EChart :option="deviceOption" height="100%" /></div>
      </GlassCard>
    </div>
  </div>
  </div>
</template>
