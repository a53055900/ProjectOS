<script setup lang="ts">
/** 成本总览（全局版）：跨项目成本聚合 + 利润排行 + 列表 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassTable from '@/components/glass/GlassTable.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { usePermission } from '@/composables/usePermission'
import { costService } from '@/services/costService'
import { alertSummary, buildCostAlerts, type CostAlert } from '@/services/costAlertService'
import { db } from '@/database'
import { COST_CATEGORY, labelOf, colorOf } from '@/constants'
import { money, fmtDate, n2, percent } from '@/utils'
import type { ProjectCost, CostCategory } from '@/models'

interface ProfitRow {
  id: string
  name: string
  income: number
  cost: number
  profit: number
  margin: number
}
import { Trash2, TriangleAlert, ShieldCheck } from '@lucide/vue'
import DemoTag from '@/components/common/DemoTag.vue'
import { isDemoId } from '@/utils/demoData'

const app = useAppStore()
const router = useRouter()
const { projOptions, projName } = useLookups()
const { ok, err } = useToast()
import MonthCheck from '@/components/MonthCheck.vue'
const { canEdit,canView } = usePermission()
const checking=ref(false)

const list = ref<ProjectCost[]>([])
const ranking = ref<ProfitRow[]>([])
const loading = ref(true)
const loadError = ref('')
const sel = ref<string>(app.settings.currentProjectId)
const newOpen = ref(false)

const projOpts = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const pid = computed(() => sel.value)

/* 成本异常预警 */
const alerts = ref<CostAlert[]>([])
const alertsLoading = ref(true)
const alertStat = computed(() => alertSummary(alerts.value))
const alertSub = computed(() => {
  if (alertsLoading.value) return '正在核对成本与回款'
  const s = alertStat.value
  if (!s.total) return '成本与回款都在正常区间'
  const bits = [s.risk ? `${s.risk} 项高风险` : '', s.warn ? `${s.warn} 项需关注` : '', s.info ? `${s.info} 项提示` : '']
  return bits.filter(Boolean).join(' · ')
})

function alertTone(level: CostAlert['level']): string {
  if (level === 'risk') return 'bg-risk/12 text-risk'
  if (level === 'warn') return 'bg-warn/14 text-warn'
  return 'bg-nv-4 text-ink-3'
}

function openProject(id?: string) {
  if (id) void router.push({ name: 'project-detail', params: { id } })
}

const totalCost = ref(0)
const totalIncome = ref(0)
const totalProfit = ref(0)
const avgMargin = ref(0)

watch(sel, (v) => void app.setCurrentProject(v))

const profitCols = [
  { key: 'name', label: '项目', width: '34%' },
  { key: 'income', label: '收入', align: 'right' as const },
  { key: 'cost', label: '成本', align: 'right' as const },
  { key: 'profit', label: '合同结余', align: 'right' as const },
  { key: 'margin', label: '结余率', align: 'right' as const },
]

const costCols = [
  { key: 'title', label: '名称', width: '30%' },
  { key: 'category', label: '分类' },
  { key: 'project', label: '项目' },
  { key: 'amount', label: '金额', align: 'right' as const },
  { key: 'date', label: '日期', align: 'right' as const },
  { key: 'op', label: '操作', align: 'right' as const, width: '64px' },
]

async function loadAlerts() {
  alertsLoading.value = true
  try {
    alerts.value = await buildCostAlerts({ projectId: pid.value || undefined })
  } finally {
    alertsLoading.value = false
  }
}

async function load() {
  const target = pid.value
  loading.value = true
  loadError.value = ''
  let all: ProjectCost[] = []
  try {
    all = await db.costs.toArray()
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '请稍后重试'
    loading.value = false
    return
  }
  if (pid.value !== target) return // 等待期间又切了项目，丢弃这次的旧数据
  list.value = target ? all.filter((c) => c.projectId === target) : all

  if (target) {
    const [s, p] = await Promise.all([costService.summary(target), costService.profitRanking()])
    if (pid.value !== target) return
    ranking.value = p.filter((r) => r.id === target)
    totalCost.value = s.total
    totalIncome.value = s.income
    totalProfit.value = s.profit
    avgMargin.value = s.margin
  } else {
    const [projects, p] = await Promise.all([db.projects.toArray(), costService.profitRanking()])
    if (pid.value !== target) return
    totalIncome.value = projects.reduce((a, x) => a + x.contractAmount, 0)
    totalCost.value = all.reduce((a, c) => a + c.amount, 0)
    totalProfit.value = totalIncome.value - totalCost.value
    ranking.value = p
    const margins = p.map((r) => r.margin)
    avgMargin.value = margins.length ? n2(margins.reduce((a, b) => a + b, 0) / margins.length) : 0
  }
  loading.value = false
  await loadAlerts()
}

/* 切项目要整页重算：列表、汇总、利润都跟着项目走，只刷告警会留下上一个项目的数字 */
watch(sel, () => void load())

onMounted(load)

/* ----- 新增 ----- */
const nProj = ref<string>(pid.value || app.projects[0]?.id || '')
const nCat = ref<CostCategory>('material')
const nAmount = ref<number>(0)
const nDate = ref<string>(new Date().toISOString().slice(0, 10))
const nTitle = ref<string>('')

async function submitNew() {
  if (!nProj.value) return err('请选择项目')
  if (!nTitle.value.trim()) return err('请填写名称')
  if (nAmount.value <= 0) return err('金额必须大于 0')
  await costService.create({
    projectId: nProj.value,
    category: nCat.value,
    amount: nAmount.value,
    date: nDate.value,
    title: nTitle.value.trim(),
  })
  ok('已新增成本')
  newOpen.value = false
  nTitle.value = ''
  nAmount.value = 0
  await load()
}
async function remove(c: ProjectCost) {
  await costService.remove(c.id)
  ok('已删除')
  await load()
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="成本总览" subtitle="跨项目成本与利润分析">
      <template #actions>
        <GlassButton v-if="canEdit('cost') && canView('settlement') && canView('contract')" size="sm" @click="checking=true">月结核对</GlassButton>
        <GlassButton v-if="canEdit('cost')" variant="primary" size="sm" @click="newOpen = true">新增成本</GlassButton>
      </template>
    </PageHeader>
    <MonthCheck v-if="checking" :project="pid" @close="checking=false"/>

    <section class="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <!-- 金额一律用完整 ¥ 千分位，和下面表格同口径；原来这里用「万」，同一个数两种写法 -->
      <GlassStat label="总成本" :value="money(totalCost)" tone="accent" />
      <GlassStat label="合同总收入" :value="money(totalIncome)" tone="ok" />
      <GlassStat label="合同减已录成本" :value="money(totalProfit)" :tone="totalProfit >= 0 ? 'ok' : 'risk'" />
      <GlassStat label="合同结余率" :value="percent(avgMargin)" tone="violet" :hint="avgMargin > 40 ? '成本可能没录全，见下方预警' : undefined" />
    </section>

    <GlassCard padding="sm" class="mb-3">
      <GlassInput v-model="sel" size="sm" :options="projOpts" />
    </GlassCard>

    <GlassCard class="mb-3">
      <div class="mb-2.5 flex items-center gap-2">
        <component :is="alerts.length ? TriangleAlert : ShieldCheck" class="h-4 w-4" :class="alerts.length ? 'text-warn' : 'text-ok'" />
        <h3 class="text-[14px] font-semibold text-ink-1">成本异常预警</h3>
        <GlassBadge v-if="alertStat.total" :label="String(alertStat.total)" size="xs" :tone="alertStat.risk ? 'risk' : 'warn'" />
        <span class="ml-auto text-[12px] text-ink-4">{{ alertSub }}</span>
      </div>

      <div v-if="alertsLoading" class="grid gap-2">
        <div v-for="i in 2" :key="i" class="h-14 animate-pulse rounded-[14px] bg-nv-2/70" />
      </div>
      <p v-else-if="!alerts.length" class="flex items-center gap-2 rounded-[14px] bg-ok/8 px-3 py-3 text-[12.5px] text-ink-2">
        <ShieldCheck class="h-4 w-4 shrink-0 text-ok" />
        没有发现异常：毛利率、预算、科目、回款都在正常区间。
      </p>
      <ul v-else class="grid gap-2">
        <li v-for="a in alerts" :key="a.id" class="flex items-start gap-2.5 rounded-[14px] bg-nv-2/60 px-3 py-2.5">
          <span class="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full" :class="alertTone(a.level)">
            <TriangleAlert class="h-3.5 w-3.5" />
          </span>
          <div class="min-w-0 flex-1">
            <p class="text-[13px] font-medium leading-snug text-ink-1">{{ a.title }}</p>
            <p class="mt-0.5 text-[12px] leading-snug text-ink-3">{{ a.detail }}</p>
            <p v-if="a.action" class="mt-1 text-[12px] text-accent">建议：{{ a.action }}</p>
          </div>
          <GlassButton v-if="a.projectId" variant="ghost" size="sm" @click="openProject(a.projectId)">查看</GlassButton>
        </li>
      </ul>
    </GlassCard>

    <GlassCard title="项目结余排行" subtitle="合同额减已录成本，未扣除剩余工程成本" class="mb-3">
      <GlassEmpty v-if="!ranking.length && !loading" text="暂无数据" />
      <GlassTable v-else :columns="profitCols" :rows="ranking" :loading="loading" row-key="id">
        <template #row="{ row }">
          <td class="px-4 py-3 text-ink-1">{{ row.name }}</td>
          <td class="t-num px-4 py-3 text-right text-ink-2">{{ money(row.income) }}</td>
          <td class="t-num px-4 py-3 text-right text-ink-2">{{ money(row.cost) }}</td>
          <td class="t-num px-4 py-3 text-right font-medium" :class="row.profit >= 0 ? 'text-ok' : 'text-risk'">{{ money(row.profit) }}</td>
          <td class="t-num px-4 py-3 text-right" :class="row.margin >= 0 ? 'text-ok' : 'text-risk'">{{ percent(row.margin) }}</td>
        </template>
      </GlassTable>
    </GlassCard>

    <CrudTable
      :error="loadError"
      @retry="load"
      :columns="costCols"
      :rows="list"
      :loading="loading"
      row-key="id"
      hoverable
      empty-text="暂无成本记录"
      @new="newOpen = true"
    >
      <template #row="{ row }">
          <td class="px-4 py-3 text-ink-1">{{ row.title }}</td>
          <td class="px-4 py-3"><GlassBadge :label="labelOf(COST_CATEGORY, row.category)" :color="colorOf(COST_CATEGORY, row.category)" size="xs" /></td>
          <td class="px-4 py-3 text-ink-2">
            <div class="flex items-center gap-1.5">
              <span class="min-w-0 truncate" :title="projName(row.projectId)">{{ projName(row.projectId) }}</span>
              <DemoTag v-if="isDemoId(row.projectId)" compact />
            </div>
          </td>
          <td class="t-num px-4 py-3 text-right font-medium text-ink-1">{{ money(row.amount) }}</td>
          <td class="t-num px-4 py-3 text-right text-ink-3">{{ fmtDate(row.date) }}</td>
          <td class="px-4 py-3 text-right">
            <button
              v-if="canEdit('cost')"
              class="rounded-full p-1.5 text-ink-3 transition-colors hover:bg-risk/10 hover:text-risk"
              title="删除"
              @click.stop="remove(row)"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          </td>
        </template>
        <template #card="{ row }">
          <div class="glass rounded-[18px] p-3.5">
            <div class="flex items-center justify-between gap-2">
              <span class="truncate text-[13.5px] font-medium text-ink-1">{{ row.title }}</span>
              <span class="t-num text-[13px] font-medium text-ink-1">{{ money(row.amount) }}</span>
            </div>
            <div class="mt-1.5 flex items-center gap-2 text-[12px] text-ink-3">
              <GlassBadge :label="labelOf(COST_CATEGORY, row.category)" :color="colorOf(COST_CATEGORY, row.category)" size="xs" />
              <span>{{ projName(row.projectId) }}</span>
              <span>{{ fmtDate(row.date) }}</span>
            </div>
          </div>
        </template>
      </CrudTable>

    <GlassSheet :open="newOpen" title="新增成本" subtitle="登记一笔项目支出" @close="newOpen = false">
      <div class="space-y-3">
        <GlassInput v-model="nProj" label="项目" :options="projOptions()" />
        <GlassInput v-model="nCat" label="分类" :options="COST_CATEGORY" />
        <GlassInput v-model="nTitle" label="名称" placeholder="如：材料采购 / 人工工时" />
        <div class="grid grid-cols-2 gap-2.5">
          <GlassInput v-model="nAmount" label="金额" type="number" placeholder="0" />
          <GlassInput v-model="nDate" label="日期" type="date" />
        </div>
      </div>
      <template #footer>
        <div class="flex gap-2.5">
          <GlassButton variant="ghost" block @click="newOpen = false">取消</GlassButton>
          <GlassButton variant="primary" block @click="submitNew">保存</GlassButton>
        </div>
      </template>
    </GlassSheet>
  </div>
</template>
