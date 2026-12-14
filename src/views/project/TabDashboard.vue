<script setup lang="ts">
/** 项目驾驶舱：全部指标由业务数据自动计算，支持逐级下钻（P0-7 数据血缘） */
import { computed, onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { projectMetrics, laborDrillDown, costDrillDown, type ProjectMetrics } from '@/metrics/project'
import { computeEvm, type EvmSnapshot } from '@/metrics/evm'
import EChart from '@/components/charts/EChart.vue'
import { projectService } from '@/services/projectService'
import { HEALTH_LEVEL, COST_CATEGORY, labelOf, colorOf } from '@/constants'
import type { AnyRows } from '@/types'
import { clamp, money, n2 } from '@/utils'
import type { Project } from '@/models'
import { AlertTriangle, Cpu, Package, RefreshCw, Users, Wallet } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()

const m = ref<ProjectMetrics | null>(null)
const evm = ref<EvmSnapshot | null>(null)
const loading = ref(true)
const recalcing = ref(false)

/* 下钻 */
const drill = ref<{ title: string; rows: Record<string, unknown>[]; columns: { key: string; label: string; align?: 'right' }[] } | null>(null)

async function load() {
  loading.value = true
  m.value = await projectMetrics(props.projectId)
  evm.value = await computeEvm(props.projectId)
  loading.value = false
}
onMounted(load)

async function recalc() {
  recalcing.value = true
  await projectService.recalc(props.projectId)
  await load()
  recalcing.value = false
}

async function openLabor() {
  const rows = await laborDrillDown(props.projectId)
  drill.value = {
    title: `人工成本明细 · ${money(m.value?.laborCost ?? 0)}`,
    rows: rows as AnyRows,
    columns: [
      { key: 'employeeName', label: '人员' },
      { key: 'date', label: '日期' },
      { key: 'hours', label: '工时', align: 'right' },
      { key: 'hourRate', label: '单价', align: 'right' },
      { key: 'cost', label: '成本', align: 'right' },
      { key: 'content', label: '工作内容' },
    ],
  }
}

async function openCost() {
  const rows = await costDrillDown(props.projectId)
  drill.value = {
    title: `成本明细 · ${money(m.value?.actualCost ?? 0)}`,
    rows: rows as AnyRows,
    columns: [
      { key: 'date', label: '日期' },
      { key: 'title', label: '名称' },
      { key: 'category', label: '分类' },
      { key: 'amount', label: '金额', align: 'right' },
      { key: 'origin', label: '来源' },
    ],
  }
}

const healthOpt = computed(() => HEALTH_LEVEL.find((h) => h.value === m.value?.health) ?? HEALTH_LEVEL[0]!)

const costRows = computed(() =>
  (Object.entries(m.value?.costByCategory ?? {}) as [string, number][])
    .filter(([, v]) => v > 0)
    .map(([k, v]) => ({
      key: k,
      label: labelOf(COST_CATEGORY, k as (typeof COST_CATEGORY)[number]['value']),
      color: colorOf(COST_CATEGORY, k as (typeof COST_CATEGORY)[number]['value']),
      value: v,
      pct: m.value?.actualCost ? n2((v / m.value.actualCost) * 100) : 0,
    }))
    .sort((a, b) => b.value - a.value),
)

const laborTop = computed(() => (m.value?.laborRows ?? []).slice(0, 6))
const maxLaborHours = computed(() => Math.max(1, ...laborTop.value.map((r) => r.hours)))

const evmChartOption = computed(() => {
  if (!evm.value) return {}
  const dates = evm.value.series.map((p) => p.date)
  return {
    grid: { left: 56, right: 16, top: 16, bottom: 32 },
    tooltip: { trigger: 'axis' },
    legend: { show: false },
    xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#888' } },
    yAxis: { type: 'value', axisLabel: { fontSize: 10, color: '#888', formatter: (v: number) => (v / 10000).toFixed(1) + '万' } },
    series: [
      { name: 'PV', type: 'line', smooth: true, data: evm.value.series.map((p) => p.pv), itemStyle: { color: '#0A84FF' }, areaStyle: { opacity: 0.06 } },
      { name: 'EV', type: 'line', smooth: true, data: evm.value.series.map((p) => p.ev), itemStyle: { color: '#30D158' } },
      { name: 'AC', type: 'line', smooth: true, data: evm.value.series.map((p) => p.ac), itemStyle: { color: '#FF9F0A' } },
    ],
  }
})

function num(v: unknown): string {
  return typeof v === 'number' ? String(v) : String(v ?? '—')
}
</script>

<template>
  <div v-if="loading" class="grid gap-3 lg:grid-cols-2">
    <GlassCard><GlassSkeleton :lines="6" /></GlassCard>
    <GlassCard><GlassSkeleton :lines="6" /></GlassCard>
  </div>

  <div v-else-if="m" class="space-y-3">
    <!-- 顶部：健康度 + 核心金额 -->
    <GlassCard padding="lg">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2.5">
          <span class="text-[14px] font-medium text-ink-1">项目健康度</span>
          <GlassBadge :label="healthOpt.label" :tone="healthOpt.tone" />
          <span class="t-num text-[12px] text-ink-3">{{ m.healthScore }} 分</span>
        </div>
        <GlassButton size="sm" variant="secondary" :disabled="recalcing" @click="recalc">
          <RefreshCw class="h-3.5 w-3.5" :class="recalcing && 'animate-spin'" />重算指标
        </GlassButton>
      </div>

      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <div class="rounded-[16px] bg-nv-1 px-3 py-2.5">
          <p class="text-[12px] text-ink-3">合同金额</p>
          <p class="t-num mt-0.5 text-[16px] font-semibold text-accent">{{ money(m.contractAmount, true) }}</p>
        </div>
        <div class="rounded-[16px] bg-nv-1 px-3 py-2.5">
          <p class="text-[12px] text-ink-3">预算成本</p>
          <p class="t-num mt-0.5 text-[16px] font-semibold text-ink-1">{{ money(m.budgetCost, true) }}</p>
        </div>
        <button class="rounded-[16px] bg-nv-1 px-3 py-2.5 text-left transition-colors hover:bg-nv-2" @click="openCost">
          <p class="text-[12px] text-ink-3">实际成本 ›</p>
          <p class="t-num mt-0.5 text-[16px] font-semibold text-warn">{{ money(m.actualCost, true) }}</p>
        </button>
        <div class="rounded-[16px] bg-nv-1 px-3 py-2.5">
          <p class="text-[12px] text-ink-3">预计最终成本</p>
          <p class="t-num mt-0.5 text-[16px] font-semibold text-ink-1">{{ money(m.forecastCost, true) }}</p>
        </div>
        <div class="rounded-[16px] bg-nv-1 px-3 py-2.5">
          <p class="text-[12px] text-ink-3">实际利润</p>
          <p class="t-num mt-0.5 text-[16px] font-semibold" :class="m.actualProfit >= 0 ? 'text-ok' : 'text-risk'">
            {{ money(m.actualProfit, true) }}
          </p>
        </div>
        <div class="rounded-[16px] bg-nv-1 px-3 py-2.5">
          <p class="flex items-center gap-1 text-[12px] text-ink-3">
            毛利率
            <span v-if="evm && !evm.complete" class="rounded-full bg-warn/15 px-1.5 text-[12px] text-warn">仅供参考</span>
          </p>
          <p class="t-num mt-0.5 text-[16px] font-semibold" :class="m.margin >= 0 ? 'text-ok' : 'text-risk'">{{ m.margin }}%</p>
          <p v-if="evm && !evm.complete" class="mt-0.5 text-[12px] leading-tight text-warn">
            成本缺 {{ evm.coverage.filter((c) => c.amount <= 0).map((c) => c.label).join('、') }}
          </p>
        </div>
      </div>

      <div v-if="m.budgetCost > 0" class="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[12px] text-ink-3">成本偏差（预算 − 实际）</p>
          <p class="t-num mt-0.5 text-[13.5px] font-medium" :class="m.costDeviation >= 0 ? 'text-ok' : 'text-risk'">
            {{ money(m.costDeviation) }}
          </p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="text-[12px] text-ink-3">预计利润</p>
          <p class="t-num mt-0.5 text-[13.5px] font-medium" :class="m.forecastProfit >= 0 ? 'text-ok' : 'text-risk'">
            {{ money(m.forecastProfit, true) }}
          </p>
        </div>
        <div class="rounded-[14px] bg-nv-1 px-3 py-2">
          <p class="flex items-center gap-1 text-[12px] text-ink-3"><Wallet class="h-3 w-3" />回款 / 未回款</p>
          <p class="t-num mt-0.5 text-[13.5px] font-medium text-ink-1">
            {{ money(m.received, true) }} / <span class="text-warn">{{ money(m.outstanding, true) }}</span>
          </p>
        </div>
      </div>
    </GlassCard>

    <div class="grid gap-3 lg:grid-cols-2">
      <!-- 进度 -->
      <GlassCard title="项目进度" :subtitle="`自动 ${m.autoProgress}% · 计划 ${m.plannedProgress}%`" padding="lg">
        <div class="mb-3">
          <div class="mb-1.5 flex items-end justify-between">
            <span class="text-[12.5px] text-ink-3">总体进度</span>
            <span class="t-num text-[22px] font-semibold leading-none text-ink-1">{{ Math.round(clamp(m.progress ?? 0)) }}%</span>
          </div>
          <GlassProgress :value="m.progress" size="lg" />
          <p class="mt-2 text-[12px]" :class="m.progressDeviation < -5 ? 'text-risk' : 'text-ink-3'">
            {{ m.progressDeviation >= 0 ? '领先计划' : '落后计划' }} {{ Math.abs(m.progressDeviation) }}%
            <template v-if="m.remainDays !== null">
              · {{ m.remainDays < 0 ? `超期 ${Math.abs(m.remainDays)} 天` : `剩余 ${m.remainDays} 天` }}
            </template>
          </p>
        </div>
        <div class="space-y-2">
          <div v-for="p in m.phases" :key="p.id">
            <div class="mb-1 flex items-center justify-between text-[12px]">
              <span class="text-ink-2">{{ p.name }}</span>
              <span class="t-num text-ink-3">{{ p.progress }}% · 权重 {{ p.weight }}</span>
            </div>
            <GlassProgress :value="p.progress" size="thin" :tone="p.progress >= 100 ? 'ok' : p.progress > 0 ? 'accent' : 'idle'" />
          </div>
          <p v-if="!m.phases.length" class="py-3 text-center text-[12px] text-ink-4">未配置阶段，去「编辑项目」添加</p>
        </div>
      </GlassCard>

      <!-- 成本结构 -->
      <GlassCard title="成本结构" :subtitle="`合计 ${money(m.actualCost, true)} · 点击下钻`" padding="lg">
        <button v-for="c in costRows" :key="c.key" class="mb-2.5 w-full text-left" @click="openCost">
          <div class="mb-1 flex items-center justify-between text-[12px]">
            <span class="flex items-center gap-1.5 text-ink-2">
              <span class="h-2 w-2 rounded-full" :style="{ background: c.color }" />{{ c.label }}
            </span>
            <span class="t-num text-ink-3">{{ money(c.value) }} · {{ c.pct }}%</span>
          </div>
          <div class="h-1.5 overflow-hidden rounded-full bg-nv-4">
            <div class="h-full rounded-full" :style="{ width: c.pct + '%', background: c.color }" />
          </div>
        </button>
        <p v-if="!costRows.length" class="py-6 text-center text-[12px] text-ink-4">暂无成本记录</p>
      </GlassCard>

      <!-- 人员 -->
      <GlassCard title="人员与工时" :subtitle="`${m.memberCount} 人 · 累计 ${Math.round(m.totalHours)} 小时`" padding="lg">
        <div class="mb-3 grid grid-cols-3 gap-2.5">
          <div class="rounded-[14px] bg-nv-1 px-3 py-2">
            <p class="text-[12px] text-ink-3">本月工时</p>
            <p class="t-num mt-0.5 text-[15px] font-semibold text-ink-1">{{ Math.round(m.monthHours) }}h</p>
          </div>
          <button class="rounded-[14px] bg-nv-1 px-3 py-2 text-left transition-colors hover:bg-nv-2" @click="openLabor">
            <p class="text-[12px] text-ink-3">人工成本 ›</p>
            <p class="t-num mt-0.5 text-[15px] font-semibold text-ok">{{ money(m.laborCost, true) }}</p>
          </button>
          <div class="rounded-[14px] bg-nv-1 px-3 py-2">
            <p class="text-[12px] text-ink-3">参与人数</p>
            <p class="t-num mt-0.5 text-[15px] font-semibold text-ink-1">{{ m.memberCount }}</p>
          </div>
        </div>
        <ul class="space-y-2">
          <li v-for="r in laborTop" :key="r.employeeId" class="flex items-center gap-2.5">
            <Users class="h-3.5 w-3.5 shrink-0 text-ink-3" />
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between">
                <span class="truncate text-[12.5px] text-ink-1">{{ r.name }}</span>
                <span class="t-num text-[12px] text-ink-2">{{ r.hours }}h · {{ money(r.cost, true) }}</span>
              </div>
              <div class="mt-1 h-1 overflow-hidden rounded-full bg-nv-4">
                <div class="h-full rounded-full bg-ok" :style="{ width: (r.hours / maxLaborHours) * 100 + '%' }" />
              </div>
            </div>
          </li>
          <li v-if="!laborTop.length" class="py-4 text-center text-[12px] text-ink-4">暂无工时记录</li>
        </ul>
      </GlassCard>

      <!-- EVM S 曲线（P3-1） -->
      <GlassCard
        v-if="evm"
        :title="`成本 S 曲线 · ${evm.statusText}`"
        :subtitle="evm.complete ? `BAC ${money(evm.bac, true)} · EAC ${money(evm.eac, true)}` : `BAC ${money(evm.bac, true)} · 成本未录全，EAC 暂不估算`"
        padding="lg"
      >
        <template #action>
          <div class="flex items-center gap-2.5 text-[12px]">
            <template v-if="evm.complete">
              <span class="inline-flex items-center gap-1.5"><span class="font-mono text-accent">CPI</span><b class="font-mono text-ink-1">{{ evm.cpi.toFixed(2) }}</b></span>
              <span class="inline-flex items-center gap-1.5"><span class="font-mono text-warn">SPI</span><b class="font-mono text-ink-1">{{ evm.spi.toFixed(2) }}</b></span>
            </template>
            <GlassBadge v-else label="成本未录全" tone="warn" size="xs" />
          </div>
        </template>
        <div v-if="evm.series.length >= 2" class="h-[220px]">
          <EChart :option="evmChartOption" :height="220" />
        </div>
        <p v-else class="py-6 text-center text-[12.5px] text-ink-3">数据点不足，无法绘制 S 曲线</p>
        <div class="mt-3 flex flex-wrap items-center gap-3 text-[12px] text-ink-3">
          <span class="inline-flex items-center gap-1.5"><span class="inline-block h-2.5 w-2.5 rounded-full bg-accent"></span>PV 计划值</span>
          <span class="inline-flex items-center gap-1.5"><span class="inline-block h-2.5 w-2.5 rounded-full bg-ok"></span>EV 挣值</span>
          <span class="inline-flex items-center gap-1.5"><span class="inline-block h-2.5 w-2.5 rounded-full bg-warn"></span>AC 实际成本</span>
          <span v-if="evm.complete" class="ml-auto" :class="evm.status === 'critical' ? 'text-risk' : evm.status === 'risk' ? 'text-warn' : 'text-ok'">
            CPI {{ evm.cpi.toFixed(2) }} · SPI {{ evm.spi.toFixed(2) }} · 偏差 {{ money(evm.vac) }}
          </span>
          <span v-else class="ml-auto text-warn">
            成本只录了 {{ evm.covered }}/4 类（缺：{{ evm.coverage.filter((c) => c.amount <= 0).map((c) => c.label).join('、') }}），CPI / EAC 暂不展示
          </span>
        </div>
      </GlassCard>

      <!-- 设备四率 -->
      <GlassCard title="设备完成率" :subtitle="`计划 ${m.device.planQty} 台/件`" padding="lg">
        <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div v-for="d in [
            { label: '到货', qty: m.device.arrivedQty, rate: m.device.arrivedRate, color: '#40C8E0' },
            { label: '安装', qty: m.device.installedQty, rate: m.device.installedRate, color: '#30D158' },
            { label: '调试', qty: m.device.debuggedQty, rate: m.device.debuggedRate, color: '#0A84FF' },
            { label: '验收', qty: m.device.acceptedQty, rate: m.device.acceptedRate, color: '#BF5AF2' },
          ]" :key="d.label" class="rounded-[16px] bg-nv-1 p-3">
            <p class="text-[12px] text-ink-3">{{ d.label }}</p>
            <p class="t-num mt-1 text-[18px] font-semibold leading-none" :style="{ color: d.color }">{{ d.rate }}%</p>
            <p class="t-num mt-1 text-[12px] text-ink-4">{{ d.qty }} / {{ m.device.planQty }}</p>
          </div>
        </div>
        <div v-if="m.device.criticalShortage.length" class="mt-3 rounded-[14px] bg-risk/10 p-3">
          <p class="mb-1 flex items-center gap-1.5 text-[12px] text-risk">
            <AlertTriangle class="h-3.5 w-3.5" />关键设备到货不足
          </p>
          <p class="text-[12px] text-ink-2">
            {{ m.device.criticalShortage.map((x) => `${x.name} ${x.rate}%`).join(' · ') }}
          </p>
        </div>
        <div class="mt-3 flex items-center gap-4 text-[12px] text-ink-3">
          <span class="flex items-center gap-1"><Cpu class="h-3.5 w-3.5" />设备总值 {{ money(m.device.totalValue, true) }}</span>
          <span v-if="m.device.faultQty" class="text-risk">故障 {{ m.device.faultQty }}</span>
        </div>
      </GlassCard>

      <!-- 材料 -->
      <GlassCard title="材料消耗" padding="lg">
        <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div class="rounded-[16px] bg-nv-1 p-3">
            <p class="text-[12px] text-ink-3">计划用量</p>
            <p class="t-num mt-1 text-[18px] font-semibold text-ink-1">{{ m.material.planQty }}</p>
          </div>
          <div class="rounded-[16px] bg-nv-1 p-3">
            <p class="text-[12px] text-ink-3">已采购</p>
            <p class="t-num mt-1 text-[18px] font-semibold text-accent">{{ m.material.purchasedQty }}</p>
          </div>
          <div class="rounded-[16px] bg-nv-1 p-3">
            <p class="text-[12px] text-ink-3">已使用</p>
            <p class="t-num mt-1 text-[18px] font-semibold text-warn">{{ m.material.usedQty }}</p>
          </div>
          <div class="rounded-[16px] bg-nv-1 p-3">
            <p class="text-[12px] text-ink-3">剩余</p>
            <p class="t-num mt-1 text-[18px] font-semibold text-ink-1">{{ m.material.remainingQty }}</p>
          </div>
        </div>
        <p class="mt-3 flex items-center gap-1.5 text-[12px] text-ink-3">
          <Package class="h-3.5 w-3.5" />已使用金额 {{ money(m.material.usedAmount) }}
        </p>
      </GlassCard>

      <!-- 问题 / 风险 / 任务 -->
      <GlassCard title="问题 · 风险 · 任务" padding="lg">
        <div class="grid grid-cols-3 gap-2.5">
          <div class="rounded-[16px] bg-nv-1 p-3">
            <p class="text-[12px] text-ink-3">未关闭问题</p>
            <p class="t-num mt-1 text-[18px] font-semibold" :class="m.issue.open ? 'text-warn' : 'text-ink-1'">{{ m.issue.open }}</p>
            <p class="mt-1 text-[12px] text-ink-4">高风险 {{ m.issue.high }} · 逾期 {{ m.issue.overdue }}</p>
          </div>
          <div class="rounded-[16px] bg-nv-1 p-3">
            <p class="text-[12px] text-ink-3">未关闭风险</p>
            <p class="t-num mt-1 text-[18px] font-semibold" :class="m.risk.high ? 'text-risk' : 'text-ink-1'">{{ m.risk.open }}</p>
            <p class="mt-1 text-[12px] text-ink-4">高风险 {{ m.risk.high }}</p>
          </div>
          <div class="rounded-[16px] bg-nv-1 p-3">
            <p class="text-[12px] text-ink-3">任务</p>
            <p class="t-num mt-1 text-[18px] font-semibold text-ink-1">{{ m.task.done }}/{{ m.task.total }}</p>
            <p class="mt-1 text-[12px] text-ink-4">逾期 {{ m.task.overdue }}</p>
          </div>
        </div>
      </GlassCard>
    </div>

    <!-- 下钻弹层 -->
    <GlassModal :open="!!drill" :title="drill?.title ?? ''" subtitle="可追溯到原始业务单据" width="900px" @close="drill = null">
      <div class="max-h-[60vh] overflow-auto">
        <table class="w-full text-[12.5px]">
          <thead class="sticky top-0 bg-[var(--nv-1)]">
            <tr class="text-left text-[12px] text-ink-3">
              <th v-for="c in drill?.columns" :key="c.key" class="px-3 py-2" :class="c.align === 'right' && 'text-right'">{{ c.label }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) in drill?.rows" :key="i" class="border-t border-nv-line">
              <td v-for="c in drill?.columns" :key="c.key" class="px-3 py-2" :class="[c.align === 'right' ? 't-num text-right' : '', c.key === 'content' ? 'text-ink-2' : 'text-ink-1']">
                <template v-if="c.key === 'category'">{{ labelOf(COST_CATEGORY, r[c.key] as (typeof COST_CATEGORY)[number]['value']) }}</template>
                <template v-else-if="c.key === 'origin'">
                  <GlassBadge :label="String(r[c.key] ?? '') === 'auto' ? '自动' : '手工'" :tone="String(r[c.key] ?? '') === 'auto' ? 'ok' : 'idle'" size="xs" />
                </template>
                <template v-else-if="c.key === 'amount' || c.key === 'cost'">{{ money(Number(r[c.key])) }}</template>
                <template v-else>{{ num(r[c.key]) }}</template>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="!drill?.rows.length" class="py-8 text-center text-[12.5px] text-ink-4">暂无明细</p>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="drill = null">关闭</GlassButton>
      </template>
    </GlassModal>
  </div>

  <GlassCard v-else padding="lg">
    <p class="py-8 text-center text-[13px] text-ink-3">暂无指标数据</p>
  </GlassCard>
</template>
