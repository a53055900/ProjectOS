<script setup lang="ts">
/**
 * 报表中心总览
 *
 * 8 个业务模块报表的卡片化入口 + 实时数据量预览
 * 点击卡片跳转到对应模块，模块顶部「导出 Excel」按钮按当前筛选一键导出。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import BiFilterPanel from '@/components/bi/BiFilterPanel.vue'
import { contractService } from '@/services/contractService'
import { purchaseService } from '@/services/purchaseService'
import { db } from '@/database'
import { money, n2 } from '@/utils'
import { materialOverview } from '@/metrics/charts'
import { hasProjectDim, loadBiDataset } from '@/composables/useBiDataset'
import { useAutomationEvents } from '@/composables/useAutomationEvents'
import { useBiFilterStore } from '@/stores/biFilter'
import {
  Users,
  Cpu,
  Package,
  ListChecks,
  FileSignature,
  ShoppingCart,
  ClipboardList,
  ShieldAlert,
  type LucideIcon,
} from '@lucide/vue'

const router = useRouter()

/** 被「数据中心」以页签形式嵌入时，页头由外壳提供，这里不再重复渲染 */
const props = withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })
void props

interface ReportCard {
  title: string
  desc: string
  icon: LucideIcon
  to: string
  count: number
  highlight: string
  tone: 'accent' | 'ok' | 'warn' | 'risk' | 'violet' | 'teal'
}

const cards = ref<ReportCard[]>([])
const loading = ref(true)
const updatedAt = ref<Date | null>(null)
const bi = useBiFilterStore()

async function load() {
  loading.value = true
  const dataset = await loadBiDataset(bi.filter)

  const [contractsAll, purchasesAll, risksAll] = await Promise.all([
    contractService.list(),
    purchaseService.list(),
    db.risks.toArray(),
  ])

  const employees = dataset.employees
  const tasks = dataset.tasks
  const reports = dataset.reports
  const devices = dataset.devices
  const matOv = materialOverview(dataset.materials)

  // 二次质检修复：合同/采购/风险按「有效项目集」收敛（项目+客户+状态级联后的结果）
  const constrained = hasProjectDim(bi.filter)
  const projectIds = new Set(dataset.projects.map((p) => p.id))
  const filterByProject = <T extends { projectId?: string }>(list: T[]) =>
    constrained ? list.filter((x) => x.projectId && projectIds.has(x.projectId)) : list

  const filteredContracts = filterByProject(contractsAll)
  const filteredPurchases = filterByProject(purchasesAll)
  const filteredRisks = filterByProject(risksAll)

  const overdueRisk = filteredRisks.filter((r) => r.status !== 'closed').length
  const activeEmp = employees.filter((e) => e.status === 'active').length
  const faultDev = devices.filter((d) => d.status === 'fault').length
  const lowMat = matOv.low
  const overdueTask = tasks.filter((t) => t.status !== 'done' && t.dueDate && t.dueDate < new Date().toISOString().slice(0, 10)).length
  const totalContract = filteredContracts.reduce((a, c) => a + c.amount, 0)
  const totalPurchase = filteredPurchases.reduce((a, p) => a + p.amount, 0)
  const totalHours = reports.reduce((a, r) => a + (r.hours ?? 0), 0)

  cards.value = [
    {
      title: '员工花名册',
      desc: '员工档案 · 工时排行 · 入职日期',
      icon: Users,
      to: '/employees',
      count: employees.length,
      highlight: `${activeEmp} 在职`,
      tone: 'accent',
    },
    {
      title: '设备库存',
      desc: '设备台账 · IP/序列号 · 安装日期',
      icon: Cpu,
      to: '/devices',
      count: devices.length,
      highlight: `${faultDev} 台故障`,
      tone: faultDev > 0 ? 'risk' : 'ok',
    },
    {
      title: '物资库存',
      desc: '材料台账 · 出入库 · 库存预警',
      icon: Package,
      to: '/materials',
      count: matOv.sku,
      highlight: `${lowMat} 项预警`,
      tone: lowMat > 0 ? 'warn' : 'ok',
    },
    {
      title: '施工任务',
      desc: '任务列表 · 负责人 · 截止日期',
      icon: ListChecks,
      to: '/tasks',
      count: tasks.length,
      highlight: `${overdueTask} 条逾期`,
      tone: overdueTask > 0 ? 'risk' : 'ok',
    },
    {
      title: '合同台账',
      desc: '合同金额 · 客户 · 签订日期',
      icon: FileSignature,
      to: '/contracts',
      count: filteredContracts.length,
      highlight: money(totalContract, true),
      tone: 'violet',
    },
    {
      title: '采购单',
      desc: '采购单 · 供应商 · 采购日期',
      icon: ShoppingCart,
      to: '/inventory?tab=purchases',
      count: filteredPurchases.length,
      highlight: money(totalPurchase, true),
      tone: 'teal',
    },
    {
      title: '员工日报',
      desc: '日报内容 · 工时 · 问题',
      icon: ClipboardList,
      to: '/reports',
      count: reports.length,
      highlight: `${n2(totalHours)} 累计工时`,
      tone: 'accent',
    },
    {
      title: '风险中心',
      desc: '风险等级 · 责任人 · 处理状态',
      icon: ShieldAlert,
      to: '/risks',
      count: filteredRisks.length,
      highlight: `${overdueRisk} 待处理`,
      tone: overdueRisk > 0 ? 'warn' : 'ok',
    },
  ]
  updatedAt.value = new Date()
  loading.value = false
}
onMounted(load)
useAutomationEvents(() => load())
watch(() => bi.filter, () => { load() }, { deep: true })

const TONE = {
  accent: { bg: 'bg-accent/12', text: 'text-accent', ring: 'ring-accent/24' },
  ok: { bg: 'bg-ok/12', text: 'text-ok', ring: 'ring-ok/24' },
  warn: { bg: 'bg-warn/12', text: 'text-warn', ring: 'ring-warn/24' },
  risk: { bg: 'bg-risk/12', text: 'text-risk', ring: 'ring-risk/24' },
  violet: { bg: 'bg-violet/12', text: 'text-[var(--badge-violet-fg)]', ring: 'ring-violet/24' },
  teal: { bg: 'bg-teal/12', text: 'text-[var(--badge-teal-fg)]', ring: 'ring-teal/24' },
} as const

const summary = computed(() => ({
  total: cards.value.length,
  totalRows: cards.value.reduce((a, c) => a + c.count, 0),
}))
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader v-if="!embedded" title="报表中心" subtitle="多维筛选 + Excel 导出 · 一键导出当前筛选结果到 xlsx">
      <template #actions>
        <GlassButton variant="secondary" size="sm" @click="router.push('/data-center?tab=charts')">
          图表分析
        </GlassButton>
      </template>
    </PageHeader>

    <BiFilterPanel class="mb-3" />

    <!-- 概览 -->
    <GlassCard variant="solid" padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p class="text-[13px] text-ink-2">
            共 <span class="t-num font-semibold text-ink-1">{{ summary.total }}</span> 个业务模块 · 合计
            <span class="t-num font-semibold text-ink-1">{{ summary.totalRows.toLocaleString() }}</span> 条数据
          </p>
          <p class="mt-1 text-[12px] text-ink-4">
            每个模块顶部已支持「关键词 + 多维筛选 + 日期范围 + 一键导出 Excel」，文件名含报表名 + 日期，导出文件含「筛选条件 / 数据明细 / 汇总」三个 sheet。
          </p>
        </div>
      </div>
    </GlassCard>

    <!-- 骨架按卡片形状铺满，才不会看起来像"页面没加载出来"的几条灰条 -->
    <div v-if="loading" class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-busy="true" aria-label="正在统计报表">
      <GlassCard variant="solid" v-for="i in 8" :key="i" padding="md">
        <div class="flex items-center gap-2.5">
          <div class="h-10 w-10 shrink-0 rounded-[14px] bg-nv-3" />
          <div class="min-w-0 flex-1"><GlassSkeleton :lines="2" :height="12" /></div>
        </div>
        <div class="mt-4"><GlassSkeleton :lines="1" :height="10" /></div>
      </GlassCard>
    </div>

    <div v-else class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      <GlassCard variant="solid"
        v-for="c in cards"
        :key="c.title"
        padding="md"
        class="group cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_18px_48px_-22px_rgba(10,132,255,0.45)]"
        @click="router.push(c.to)"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-2.5">
            <span
              class="grid h-10 w-10 place-items-center rounded-[14px] ring-1"
              :class="[TONE[c.tone].bg, TONE[c.tone].text, TONE[c.tone].ring]"
            >
              <component :is="c.icon" class="h-5 w-5" :stroke-width="2.1" />
            </span>
            <div>
              <h3 class="text-[14px] font-semibold text-ink-1">{{ c.title }}</h3>
              <p class="mt-0.5 text-[12px] text-ink-4">{{ c.desc }}</p>
            </div>
          </div>
          <span class="t-num text-[18px] font-semibold text-ink-1">{{ c.count.toLocaleString() }}</span>
        </div>

        <div class="mt-3 flex items-center justify-between border-t border-t-glass-nv-line pt-3">
          <span
            class="rounded-full px-2 py-0.5 text-[12px] font-medium"
            :class="[TONE[c.tone].bg, TONE[c.tone].text]"
          >
            {{ c.highlight }}
          </span>
          <span class="text-[12px] text-ink-4 group-hover:text-ink-2">进入模块 →</span>
        </div>
      </GlassCard>
    </div>

    <!-- 导出规范说明 -->
    <GlassCard variant="solid" padding="md" class="mt-4">
      <h3 class="text-[13px] font-semibold text-ink-1">导出规范</h3>
      <ul class="mt-2 space-y-1.5 text-[12px] text-ink-3">
        <li><strong class="text-ink-2">文件名</strong> · <code class="t-num">{报表名}_YYYYMMDD_HHmm.xlsx</code>（含日期+时分）</li>
        <li><strong class="text-ink-2">Sheet 1 · 筛选条件</strong> · 报表标题、生成时间、各维度筛选值、搜索关键字、备注</li>
        <li><strong class="text-ink-2">Sheet 2 · 数据明细</strong> · 当前筛选结果的全量字段（中文表头）</li>
        <li><strong class="text-ink-2">Sheet 3 · 汇总</strong> · 当前结果的关键指标合计 / 分类统计（如总额、平均进度、库存不足数）</li>
        <li><strong class="text-ink-2">列宽</strong> · 自适应首屏前 200 行的最大字符数（最长 36）</li>
      </ul>
    </GlassCard>
  </div>
</template>