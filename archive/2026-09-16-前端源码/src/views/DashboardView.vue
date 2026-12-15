<script setup lang="ts">
/** 工作台：回答"今天该关注什么"的第一屏 */
import { computed, onMounted, ref } from 'vue'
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
import { useAppStore } from '@/stores/app'
import { dashboardService, type DashboardData } from '@/services/dashboardService'
import { projectService } from '@/services/projectService'
import { reportService } from '@/services/reportService'
import { useLookups } from '@/composables/useLookups'
import { useChartTheme } from '@/composables/useChartTheme'
import { useLoad } from '@/composables/useLoad'
import { fmtDate, money, relativeDay } from '@/utils'
import { PRIORITY, PROJECT_STATUS, labelOf, type Option } from '@/constants'
import type { DailyReport, ProjectStatus, TodoItem } from '@/models'
import {
  ArrowRight,
  CalendarClock,
  Camera,
  ClipboardList,
  Cpu,
  HardHat,
  ListChecks,
  PackagePlus,
  TriangleAlert,
  Truck,
  Wrench,
} from '@lucide/vue'

const app = useAppStore()
const router = useRouter()
const { empName } = useLookups()

const data = ref<DashboardData | null>(null)
const todos = ref<TodoItem[]>([])
const recentReports = ref<DailyReport[]>([])

const { loading, error, retry } = useLoad(async () => {
  const [d, t, r] = await Promise.all([
    dashboardService.overview(),
    dashboardService.todos(),
    reportService.recent(6),
  ])
  data.value = d
  todos.value = t.slice(0, 7)
  recentReports.value = r
})

onMounted(retry)

const project = computed(() => app.currentProject)
const statusOpt = computed(
  () => PROJECT_STATUS.find((s: Option<ProjectStatus>) => s.value === project.value?.status) ?? PROJECT_STATUS[0]!,
)
const remain = computed(() => (project.value ? projectService.remainDays(project.value) : null))

const stats = computed(() => {
  const d = data.value
  return [
    { label: '项目总数', value: d?.stats.total ?? 0, unit: '个', hint: `合同总额 ${money(d?.stats.totalAmount ?? 0, true)}`, tone: 'accent' as const },
    { label: '施工中', value: d?.stats.building ?? 0, unit: '个', hint: '正在现场作业', tone: 'accent' as const },
    { label: '待验收', value: d?.stats.accepting ?? 0, unit: '个', hint: '等待甲方确认', tone: 'violet' as const },
    { label: '延期项目', value: d?.stats.delayed ?? 0, unit: '个', hint: (d?.stats.delayed ?? 0) > 0 ? '需要关注' : '无延期风险', tone: (d?.stats.delayed ?? 0) > 0 ? ('risk' as const) : ('ok' as const) },
  ]
})

const todayCards = computed(() => {
  const t = data.value?.today
  return [
    { label: '今日任务', value: t?.tasks ?? 0, icon: ListChecks, color: '#0A84FF', to: '/tasks' },
    { label: '今日施工人员', value: t?.workers ?? 0, icon: HardHat, color: '#30D158', to: '/reports' },
    { label: '今日完成任务', value: t?.doneTasks ?? 0, icon: ListChecks, color: '#5E5CE6', to: '/tasks' },
    { label: '待处理问题', value: t?.openIssues ?? 0, icon: TriangleAlert, color: '#FF453A', to: '/issues' },
    { label: '待提交日报', value: t?.missingReports ?? 0, icon: ClipboardList, color: '#FF9F0A', to: '/reports' },
    { label: '待归还工具', value: t?.overdueTools ?? 0, icon: Wrench, color: '#40C8E0', to: '/tools' },
  ]
})

const QUICK = [
  { label: '新增任务', icon: ListChecks, to: '/tasks?new=1', color: '#0A84FF' },
  { label: '填写日报', icon: ClipboardList, to: '/reports?new=1', color: '#30D158' },
  { label: '材料入库', icon: PackagePlus, to: '/materials?new=in', color: '#40C8E0' },
  { label: '材料出库', icon: Truck, to: '/materials?new=out', color: '#FF9F0A' },
  { label: '新增设备', icon: Cpu, to: '/devices?new=1', color: '#BF5AF2' },
  { label: '借用工具', icon: Wrench, to: '/tools?new=borrow', color: '#5E5CE6' },
  { label: '提交问题', icon: TriangleAlert, to: '/issues?new=1', color: '#FF453A' },
  { label: '上传照片', icon: Camera, to: '/photos?new=1', color: '#FF375F' },
]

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

const statusOption = computed(() => {
  const dist = data.value?.statusDist ?? []
  return {
    tooltip: { trigger: 'item' },
    legend: { bottom: 0, itemWidth: 8, itemHeight: 8, textStyle: { color: chartTheme.value.legend, fontSize: 11 } },
    series: [
      {
        type: 'pie',
        radius: ['52%', '76%'],
        center: ['50%', '44%'],
        avoidLabelOverlap: false,
        itemStyle: { borderColor: chartTheme.value.pieBorder, borderWidth: 3, borderRadius: 6 },
        label: { show: false },
        data: [
          { value: dist[0]?.value ?? 0, name: '施工中', itemStyle: { color: '#0A84FF' } },
          { value: dist[1]?.value ?? 0, name: '待验收', itemStyle: { color: '#BF5AF2' } },
          { value: dist[2]?.value ?? 0, name: '筹备中', itemStyle: { color: '#8E8E93' } },
          { value: dist[3]?.value ?? 0, name: '已完成', itemStyle: { color: '#30D158' } },
        ],
      },
    ],
  }
})

const PRIORITY_TONE = { high: 'risk', medium: 'warn', low: 'idle' } as const
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 pb-6 sm:px-1">
    <PageHeader title="工程项目中台" subtitle="项目施工管理 · 数据总览">
      <template #actions>
        <ProjectSwitcher />
      </template>
    </PageHeader>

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
      <!-- 1. 核心统计 -->
      <section class="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <GlassStat
          v-for="s in stats"
          :key="s.label"
          :label="s.label"
          :value="s.value"
          :unit="s.unit"
          :hint="s.hint"
          :tone="s.tone"
        />
      </section>

      <!-- 2. 当前项目 + 今日工作 -->
      <section class="mt-3 grid gap-3 xl:grid-cols-[1.55fr_1fr]">
        <GlassCard glow="accent" padding="lg">
          <template #header>
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <GlassBadge :label="statusOpt.label" :tone="statusOpt.tone" />
                  <span class="t-num text-[12px] text-ink-3">{{ project?.code }}</span>
                </div>
                <h2 class="t-display mt-2 text-[20px] font-semibold text-ink-1">{{ project?.name ?? '暂无项目' }}</h2>
                <p class="mt-0.5 text-[12.5px] text-ink-3">{{ project?.customer }} · {{ project?.address }}</p>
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
              <p class="flex items-center gap-1.5 text-[11.5px] text-ink-3">
                <CalendarClock class="h-3.5 w-3.5" />计划开始
              </p>
              <p class="t-num mt-1 text-[14px] text-ink-1">{{ fmtDate(project?.startDate) }}</p>
            </div>
            <div class="rounded-[16px] bg-nv-1 p-3">
              <p class="flex items-center gap-1.5 text-[11.5px] text-ink-3">
                <CalendarClock class="h-3.5 w-3.5" />计划结束
              </p>
              <p class="t-num mt-1 text-[14px] text-ink-1">{{ fmtDate(project?.endDate) }}</p>
            </div>
            <div class="rounded-[16px] bg-nv-1 p-3">
              <p class="text-[11.5px] text-ink-3">剩余天数</p>
              <p
                class="t-num mt-1 text-[14px]"
                :class="(remain ?? 0) < 0 ? 'text-risk' : (remain ?? 0) < 15 ? 'text-warn' : 'text-ink-1'"
              >
                {{ remain === null ? '—' : remain < 0 ? `超期 ${Math.abs(remain)} 天` : `${remain} 天` }}
              </p>
            </div>
            <div class="rounded-[16px] bg-nv-1 p-3">
              <p class="text-[11.5px] text-ink-3">项目负责人</p>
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

        <div class="flex flex-col gap-3">
          <GlassCard title="今日工作" subtitle="截至今天的现场执行情况" padding="md">
            <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-3">
              <button
                v-for="c in todayCards"
                :key="c.label"
                type="button"
                class="focus-ring group rounded-[16px] bg-nv-1 p-3 text-left transition-all duration-200 hover:bg-nv-4 active:scale-[0.97]"
                @click="router.push(c.to)"
              >
                <span
                  class="grid h-8 w-8 place-items-center rounded-[11px]"
                  :style="{ background: c.color + '1F' }"
                >
                  <component :is="c.icon" class="h-4 w-4" :style="{ color: c.color }" :stroke-width="1.9" />
                </span>
                <p class="t-num mt-2 text-[22px] font-semibold leading-none text-ink-1">{{ c.value }}</p>
                <p class="mt-1 truncate text-[11.5px] text-ink-3">{{ c.label }}</p>
              </button>
            </div>
          </GlassCard>

          <GlassCard title="项目快捷操作" padding="md">
            <div class="grid grid-cols-4 gap-2">
              <button
                v-for="a in QUICK"
                :key="a.label"
                type="button"
                class="focus-ring group flex flex-col items-center gap-1.5 rounded-[14px] p-2 transition-transform active:scale-95"
                @click="router.push(a.to)"
              >
                <span
                  class="grid h-10 w-10 place-items-center rounded-[14px] transition-transform duration-200 group-hover:scale-105"
                  :style="{ background: a.color + '1F', boxShadow: `0 6px 16px -8px ${a.color}90` }"
                >
                  <component :is="a.icon" class="h-4.5 w-4.5" :style="{ color: a.color }" :stroke-width="1.9" />
                </span>
                <span class="text-[10.5px] text-ink-3 group-hover:text-ink-2">{{ a.label }}</span>
              </button>
            </div>
          </GlassCard>
        </div>
      </section>

      <!-- 2.5 六区资源总览：财务 / 设备 / 材料 -->
      <section class="mt-3 grid gap-3 lg:grid-cols-3">
        <GlassCard title="财务总览" subtitle="合同 / 成本 / 利润（自动聚合）" padding="md">
          <div class="grid grid-cols-2 gap-2.5">
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">合同总额</p>
              <p class="t-num mt-1 text-[17px] font-semibold text-ink-1">{{ money(data?.finance.contract ?? 0, true) }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">累计成本</p>
              <p class="t-num mt-1 text-[17px] font-semibold text-ink-1">{{ money(data?.finance.cost ?? 0, true) }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">当前利润</p>
              <p class="t-num mt-1 text-[17px] font-semibold" :class="(data?.finance.profit ?? 0) >= 0 ? 'text-ok' : 'text-risk'">
                {{ money(data?.finance.profit ?? 0, true) }}
              </p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">利润率</p>
              <p class="t-num mt-1 text-[17px] font-semibold text-ink-1">{{ data?.finance.profitRate ?? 0 }}%</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">已回款</p>
              <p class="t-num mt-1 text-[14px] text-accent">{{ money(data?.finance.received ?? 0, true) }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">待回款</p>
              <p class="t-num mt-1 text-[14px] text-warn">{{ money(data?.finance.receivable ?? 0, true) }}</p>
            </div>
          </div>
        </GlassCard>

        <GlassCard title="设备状态" subtitle="全公司设备分布" padding="md">
          <div class="grid grid-cols-2 gap-2.5">
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">设备总数</p>
              <p class="t-num mt-1 text-[22px] font-semibold text-ink-1">{{ data?.device.total ?? 0 }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">已安装</p>
              <p class="t-num mt-1 text-[22px] font-semibold text-ok">{{ data?.device.installed ?? 0 }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">已调试</p>
              <p class="t-num mt-1 text-[22px] font-semibold text-accent">{{ data?.device.debugged ?? 0 }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">故障</p>
              <p class="t-num mt-1 text-[22px] font-semibold" :class="(data?.device.faulty ?? 0) > 0 ? 'text-risk' : 'text-ink-2'">
                {{ data?.device.faulty ?? 0 }}
              </p>
            </div>
          </div>
        </GlassCard>

        <GlassCard title="物料库存" subtitle="库存预警 + 本月消耗" padding="md">
          <div class="grid grid-cols-2 gap-2.5">
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">物料种类</p>
              <p class="t-num mt-1 text-[22px] font-semibold text-ink-1">{{ data?.material.total ?? 0 }}</p>
            </div>
            <div class="rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">低库存</p>
              <p class="t-num mt-1 text-[22px] font-semibold" :class="(data?.material.lowStock ?? 0) > 0 ? 'text-warn' : 'text-ink-2'">
                {{ data?.material.lowStock ?? 0 }}
              </p>
            </div>
            <div class="col-span-2 rounded-[14px] bg-nv-1 p-3">
              <p class="text-[11px] text-ink-3">本月出库</p>
              <p class="t-num mt-1 text-[16px] font-semibold text-ink-1">
                {{ data?.material.monthOut ?? 0 }} 件 · <span class="text-accent">{{ money(data?.material.monthOutAmount ?? 0, true) }}</span>
              </p>
            </div>
          </div>
        </GlassCard>
      </section>

      <!-- 3. 图表 + 待办 + 日报 -->
      <section class="mt-3 grid gap-3 xl:grid-cols-[1.55fr_1fr]">
        <div class="grid gap-3 sm:grid-cols-[1.35fr_1fr]">
          <GlassCard title="近 14 天工时趋势" subtitle="全项目人工投入（小时）">
            <EChart :option="trendOption" :height="196" />
          </GlassCard>
          <GlassCard title="项目状态分布">
            <EChart :option="statusOption" :height="196" />
          </GlassCard>
        </div>

        <GlassCard title="待办提醒" subtitle="系统自动生成">
          <template #action>
            <button
              type="button"
              class="text-[12px] text-accent transition-opacity hover:opacity-70"
              @click="router.push('/todos')"
            >
              全部
            </button>
          </template>
          <div v-if="!todos.length"><GlassEmpty compact text="暂无待办" hint="项目运行良好" /></div>
          <ul v-else class="space-y-1.5">
            <li
              v-for="t in todos"
              :key="t.id"
              class="flex items-start gap-2.5 rounded-[14px] p-2.5 transition-colors hover:bg-nv-2"
            >
              <span
                class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                :style="{
                  background: t.priority === 'high' ? '#FF453A' : t.priority === 'medium' ? '#FF9F0A' : '#8E8E93',
                }"
              />
              <button type="button" class="min-w-0 flex-1 text-left" @click="t.route && router.push(t.route)">
                <p class="truncate text-[13px] text-ink-1">{{ t.title }}</p>
                <p class="truncate text-[11.5px] text-ink-3">{{ t.desc }}</p>
              </button>
              <GlassBadge :label="labelOf(PRIORITY, t.priority)" :tone="PRIORITY_TONE[t.priority]" size="xs" />
            </li>
          </ul>
        </GlassCard>
      </section>

      <!-- 4. 最近日报 -->
      <section class="mt-3">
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
                  <span class="t-num text-[11px] text-ink-4">{{ relativeDay(r.date) }}</span>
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
