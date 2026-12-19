<script setup lang="ts">
/** 合同回款全局视图：合同台账 + 回款计划 + 客户维度汇总 + 多维筛选 + Excel 导出 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassPager from '@/components/glass/GlassPager.vue'
import { usePager } from '@/composables/usePager'
import { contractService, paymentService } from '@/services/contractService'
import { customerService } from '@/services/customerService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useReportFilter } from '@/composables/useReportFilter'
import { usePermission } from '@/composables/usePermission'
import { useAppStore } from '@/stores/app'
import { CONTRACT_STATUS, PAYMENT_KIND, labelOf } from '@/constants'
import { TODAY, money, n2 } from '@/utils'
import { exportToExcel } from '@/utils/exporters'
import type { Contract, Payment } from '@/models'
import { Download, RefreshCw, RotateCcw, Search, TriangleAlert, Wallet } from '@lucide/vue'
import DemoTag from '@/components/common/DemoTag.vue'
import { isDemoId } from '@/utils/demoData'
import { cmpText } from '@/utils/sort'

const router = useRouter()
const app = useAppStore()
const { projName, projOptions } = useLookups()
const toast = useToast()
const { canEdit, can, canDo } = usePermission()

const contracts = ref<Contract[]>([])
const payments = ref<Payment[]>([])
const loading = ref(true)
const sel = ref('')

const CONTRACT_STATUS_DICT = Object.fromEntries(CONTRACT_STATUS.map((s) => [s.value, s.label]))

/* ----------------------------- 多维筛选 + 导出 ----------------------------- */
const report = useReportFilter<Contract>({
  title: '合同台账',
  source: () => contracts.value,
  keyword: (row, kw) =>
    [row.name, row.code, row.customerName].some((v) => (v ?? '').toLowerCase().includes(kw)),
  predicates: [
    { key: 'status', field: 'status', label: '合同状态', dict: CONTRACT_STATUS_DICT },
    { key: 'customerName', field: 'customerName', label: '客户名称', type: 'text' },
    { key: 'projectId', field: 'projectId', label: '所属项目' },
    { key: 'signDate', field: 'signDate', type: 'dateRange', label: '签订日期' },
  ],
})

async function load() {
  loading.value = true
  const [c, p] = await Promise.all([contractService.list(), paymentService.list()])
  contracts.value = c.sort((a, b) => cmpText(b.signDate, a.signDate))
  payments.value = p.sort((a, b) => cmpText(a.planDate, b.planDate))
  loading.value = false
}
onMounted(load)

/** 筛选后展示的合同：与项目下拉叠加 */
const shown = computed(() => {
  const list = report.filtered.value
  return sel.value ? list.filter((c) => c.projectId === sel.value) : list
})

/* 合同台账按 20 条分页：账套常年会攒到几百份，一次性铺满屏幕不好找 */
const {
  total: cTotal,
  page: cPage,
  per: cPer,
  paged: cPaged,
  go: goCPage,
  setPer: setCPer,
  reset: resetCPage,
} = usePager(() => shown.value, 20)
watch([() => report.filterState, sel], () => resetCPage(), { deep: true })

const ownPayments = computed(() => {
  const ids = new Set(shown.value.map((c) => c.id))
  return payments.value.filter((p) => ids.has(p.contractId))
})

const totalAmount = computed(() => n2(shown.value.reduce((a, c) => a + c.amount, 0)))
const totalReceived = computed(() => n2(ownPayments.value.reduce((a, p) => a + p.received, 0)))
const totalPlan = computed(() => n2(ownPayments.value.reduce((a, p) => a + p.amount, 0)))
const uncovered = computed(() => n2(shown.value.reduce((s, c) => s + Math.max(0,c.amount - ownPayments.value.filter(p => p.contractId === c.id).reduce((a,p) => a + p.amount,0)),0)))
const overdue = computed(() =>
  ownPayments.value.filter((p) => p.received < p.amount && p.planDate < new Date().toISOString().slice(0, 10)),
)

async function syncCustomers() {
  const n = await customerService.syncFromProjects()
  toast.ok(n ? `已同步 ${n} 个客户` : '客户已全部同步')
}

/* ----------------------------- 登记回款（支持部分收款） ----------------------------- */
const payOpen = ref(false)
/** 顶部「登记回款」先让用户选哪笔：回款入口不该藏在列表底部 */
const pickOpen = ref(false)
const openPlans = computed(() => ownPayments.value.filter((p) => p.received < p.amount))
const paying = ref<Payment | null>(null)
const payForm = ref({ amount: 0, date: TODAY(), remark: '' })
const payErr = ref('')
/** 提交锁：双击/连点只发一次请求，这是客户端的第一道防重（服务端幂等是第二道） */
const paySubmitting = ref(false)

function startReceive() {
  if (!ownPayments.value.length) {
    toast.warn('还没有回款计划', '先在某份合同上点「排回款」排出节点，再来登记实际到账')
    return
  }
  if (!openPlans.value.length) {
    toast.info('没有待收的款项', '所有计划都已收齐，恭喜')
    return
  }
  pickOpen.value = true
}

function openReceive(p: Payment) {
  pickOpen.value = false
  paying.value = p
  payForm.value = { amount: n2(p.amount - p.received), date: TODAY(), remark: '' }
  payErr.value = ''
  payOpen.value = true
}

async function submitReceive() {
  const p = paying.value
  if (!p || paySubmitting.value) return
  const rest = n2(p.amount - p.received)
  const amt = n2(Number(payForm.value.amount) || 0)
  if (amt <= 0) return (payErr.value = '回款金额要大于 0')
  if (amt > rest + 0.001) return (payErr.value = `本次最多可收 ${money(rest)}`)
  paySubmitting.value = true
  payErr.value = ''
  try {
    const r = await paymentService.receive(p.id, amt, payForm.value.date || TODAY())
    toast.ok(
      '已登记回款',
      `${money(r.applied)}${r.settled ? '，该笔已结清' : `，还剩 ${money(r.remaining)} 未收`}`,
    )
    payOpen.value = false
    await load()
  } catch (e) {
    // 失败必须让用户看见：旧版把异常吞在 await 后面，界面只会"没反应"
    payErr.value = e instanceof Error ? e.message : '登记失败，请刷新后重试'
    await load()
  } finally {
    paySubmitting.value = false
  }
}

/* ----------------------------- 排回款计划（合同 → 计划） -----------------------------
   合同页原来只能对「已存在的回款计划」登记收款，新建计划得回项目详情里点。
   这里补上：选中一份合同，直接按剩余未排金额排一期。 */
const planOpen = ref(false)
const planCtx = ref<Contract | null>(null)
const planForm = ref({ kind: 'progress' as string, amount: '' as number | string, planDate: TODAY(), remark: '' })
const planErr = ref('')
const planSubmitting = ref(false)

function plannedOf(contractId: string) {
  return n2(ownPayments.value.filter((p) => p.contractId === contractId).reduce((a, p) => a + p.amount, 0))
}

function openPlan(c: Contract) {
  planCtx.value = c
  const rest = n2(c.amount - plannedOf(c.id))
  planForm.value = { kind: 'progress', amount: rest > 0 ? rest : '', planDate: TODAY(), remark: '' }
  planErr.value = ''
  planOpen.value = true
}

async function submitPlan() {
  const c = planCtx.value
  if (!c || planSubmitting.value) return
  const amt = n2(Number(planForm.value.amount) || 0)
  if (amt <= 0) return (planErr.value = '应收金额要大于 0')
  const planned = plannedOf(c.id)
  if (planned + amt > n2(c.amount) + 0.001) {
    return (planErr.value = `这份合同已排 ${money(planned)}，合同额 ${money(c.amount)}，本期最多还能排 ${money(Math.max(0, n2(c.amount - planned)))}`)
  }
  planSubmitting.value = true
  planErr.value = ''
  try {
    await paymentService.create({
      contractId: c.id,
      projectId: c.projectId,
      kind: planForm.value.kind as Payment['kind'],
      amount: amt,
      received: 0,
      planDate: planForm.value.planDate || TODAY(),
      remark: planForm.value.remark || undefined,
    })
    toast.ok('已排入回款计划', `${money(amt)} · 计划日 ${planForm.value.planDate}`)
    planOpen.value = false
    await load()
  } catch (e) {
    planErr.value = e instanceof Error ? e.message : '保存失败，请刷新后重试'
  } finally {
    planSubmitting.value = false
  }
}

/* ----------------------------- 账龄分析 ----------------------------- */
const AGING = [
  { key: 'none', label: '未逾期', tone: 'text-ink-2' },
  { key: 'd30', label: '1–30 天', tone: 'text-warn' },
  { key: 'd60', label: '31–60 天', tone: 'text-warn' },
  { key: 'd90', label: '61–90 天', tone: 'text-risk' },
  { key: 'over', label: '90 天以上', tone: 'text-risk' },
] as const

function daysPast(planDate: string) {
  const t = new Date(TODAY()).getTime() - new Date(planDate).getTime()
  return Math.floor(t / 86400000)
}

const aging = computed(() => {
  const buckets: Record<string, { count: number; amount: number }> = {}
  AGING.forEach((a) => (buckets[a.key] = { count: 0, amount: 0 }))
  ownPayments.value.forEach((p) => {
    const rest = n2(p.amount - p.received)
    if (rest <= 0) return
    const d = daysPast(p.planDate)
    const key: string = d <= 0 ? 'none' : d <= 30 ? 'd30' : d <= 60 ? 'd60' : d <= 90 ? 'd90' : 'over'
    const b = buckets[key]!
    b.count += 1
    b.amount = n2(b.amount + rest)
  })
  return AGING.map((a) => ({ ...a, ...buckets[a.key] }))
})

const worstOverdue = computed(() =>
  overdue.value.length ? Math.max(...overdue.value.map((p) => daysPast(p.planDate))) : 0,
)

/** 催款清单：逾期未收明细，按逾期天数倒排 */
const dunning = computed(() =>
  overdue.value
    .map((p) => {
      const c = contracts.value.find((x) => x.id === p.contractId)
      return {
        p,
        contract: c,
        days: daysPast(p.planDate),
        rest: n2(p.amount - p.received),
      }
    })
    .sort((a, b) => b.days - a.days),
)

function exportDunning() {
  if (!dunning.value.length) {
    toast.warn('当前没有逾期未收的款项')
    return
  }
  const rows = dunning.value.map((r) => ({
    客户: r.contract?.customerName ?? '',
    项目: projName(r.p.projectId),
    合同: r.contract?.name ?? '',
    合同编号: r.contract?.code ?? '',
    款项: labelOf(PAYMENT_KIND, r.p.kind),
    计划收款日: r.p.planDate,
    '逾期天数': r.days,
    应收: r.p.amount,
    已收: r.p.received,
    未收: r.rest,
    '催款建议': r.days > 90 ? '发律师函 / 上门对账' : r.days > 60 ? '负责人上门催收' : r.days > 30 ? '电话 + 书面催告' : '电话提醒',
  }))
  exportToExcel(`催款清单-${TODAY()}`, [
    { name: '逾期未收', rows },
    {
      name: '汇总',
      rows: [
        {
          逾期笔数: rows.length,
          未收合计: n2(dunning.value.reduce((a, r) => a + r.rest, 0)),
          最长逾期天数: worstOverdue.value,
          生成时间: TODAY(),
        },
      ],
    },
  ])
  toast.ok('已导出催款清单', `${rows.length} 笔`)
}

const STATUS_OPTS = [{ value: '', label: '全部状态' }, ...CONTRACT_STATUS.map((s) => ({ value: s.value, label: s.label }))]

/* ----------------------------- 导出 ----------------------------- */
async function doExport() {
  if (!shown.value.length) {
    toast.warn('当前筛选条件下没有合同数据可导出')
    return
  }
  const filename = await report.exportToExcel(
    (c) => ({
      合同编号: c.code,
      合同名称: c.name,
      所属项目: projName(c.projectId),
      客户: c.customerName,
      合同金额: c.amount,
      签订日期: c.signDate,
      状态: CONTRACT_STATUS_DICT[c.status] ?? c.status,
      付款方式: c.paymentTerms || '',
      质保期: c.warrantyMonths ? `${c.warrantyMonths} 个月` : '',
      备注: c.remark || '',
    }),
    {
      summary: [
        {
          项目: `${shown.value.length} / ${contracts.value.length} 份合同`,
          合同总额: shown.value.reduce((a, c) => a + c.amount, 0),
          已回款: totalReceived.value,
          合同未收: totalAmount.value - totalReceived.value,
          未排计划: uncovered.value,
          计划内未收: totalPlan.value - totalReceived.value,
          逾期笔数: overdue.value.length,
        },
      ],
      remark: `当前项目 ${sel.value ? projName(sel.value) : '全部'} · 导出人 ${app.settings.operatorName || '系统'}`,
    },
  )
  toast.ok('已导出', filename)
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="合同与回款" :subtitle="`合同台账 · 回款计划 · 应收跟踪 · 当前筛选 ${shown.length} 份`">
      <template #actions>
        <GlassButton v-if="can('contract.receive')" size="sm" variant="primary" @click="startReceive">
          <Wallet class="h-3.5 w-3.5" />登记回款
        </GlassButton>
        <GlassButton v-if="canDo('contract', 'export')" size="sm" variant="secondary" @click="doExport">
          <Download class="h-3.5 w-3.5" />导出 Excel
        </GlassButton>
        <GlassButton v-if="canEdit('contract')" size="sm" variant="ghost" @click="syncCustomers">
          <RefreshCw class="h-3.5 w-3.5" />同步客户
        </GlassButton>
      </template>
    </PageHeader>

    <section class="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <p v-if="uncovered > 0" class="col-span-full text-sm text-warn" role="status">尚有 {{ money(uncovered) }} 未排回款计划。请核对合同节点，未排期金额无法判断是否逾期。</p>
      <GlassStat label="合同总额" :value="money(totalAmount, true)" tone="accent" />
      <GlassStat label="已回款" :value="money(totalReceived, true)" tone="ok" />
      <GlassStat label="合同未收" :value="money(totalAmount - totalReceived, true)" :hint="`计划内未收 ${money(totalPlan-totalReceived)}`" tone="warn" />
      <GlassStat label="逾期未收" :value="ownPayments.length ? String(overdue.length) : '待排期'" :unit="ownPayments.length ? '笔' : ''" hint="仅统计已排期款项" tone="risk" />
    </section>

    <!-- 账龄分布 -->
    <GlassCard padding="sm" class="mb-3">
      <div class="mb-2 flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="text-[12px] font-medium text-ink-1">应收账龄</span>
          <GlassBadge v-if="worstOverdue" :label="`最长逾期 ${worstOverdue} 天`" size="xs" tone="risk" />
        </div>
        <GlassButton v-if="canDo('contract', 'export') && dunning.length" size="xs" variant="ghost" @click="exportDunning">
          <TriangleAlert class="h-3.5 w-3.5" />导出催款清单
        </GlassButton>
      </div>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <div v-for="a in aging" :key="a.key" class="rounded-xl border border-nv-line px-3 py-2">
          <p class="text-[12px] text-ink-3">{{ a.label }}</p>
          <p class="t-num mt-0.5 text-[14px] font-semibold" :class="a.tone">{{ money(a.amount, true) }}</p>
          <p class="text-[12px] text-ink-4">{{ a.count }} 笔</p>
        </div>
      </div>
    </GlassCard>

    <!-- 多维筛选工具条 -->
    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[180px] flex-1">
          <GlassInput
            v-model="report.filterState.keyword"
            size="sm"
            type="search"
            placeholder="搜索合同 / 编号 / 客户"
          >
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassSegmented v-model="report.filterState.status" :options="STATUS_OPTS" size="sm" scrollable />
        <GlassInput
          v-model="report.filterState.customerName"
          size="sm"
          placeholder="客户"
          class="max-w-[140px]"
        />
        <GlassInput
          v-model="sel"
          size="sm"
          :options="[{ value: '', label: '全部项目' }, ...projOptions()]"
          class="max-w-[160px]"
        />
      </div>
      <div class="mt-2.5 flex flex-wrap items-center gap-2.5">
        <span class="text-[12px] text-ink-3">签订日期</span>
        <GlassInput
          :model-value="report.getDateRange('signDate')[0]"
          type="date" accessible-name="合同签订日期从"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('signDate', [String(v ?? ''), report.getDateRange('signDate')[1]])"
        />
        <span class="text-[12px] text-ink-4">至</span>
        <GlassInput
          :model-value="report.getDateRange('signDate')[1]"
          type="date" accessible-name="合同签订日期至"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('signDate', [report.getDateRange('signDate')[0], String(v ?? '')])"
        />
        <GlassButton size="xs" variant="ghost" @click="report.reset">
          <RotateCcw class="h-3.5 w-3.5" />重置筛选
        </GlassButton>
        <span class="ml-auto text-[12px] text-ink-3">共 {{ shown.length }} / {{ contracts.length }} 份</span>
      </div>
    </GlassCard>

    <GlassSkeleton v-if="loading" :lines="6" />

    <div v-else class="space-y-3">
      <GlassCard title="合同台账" padding="none" radius="xl">
        <GlassEmpty v-if="!shown.length" text="暂无合同" hint="可在项目详情「合同」页签中登记" />
        <!-- 手机：合同卡片，点整卡进项目合同页 -->
        <div v-if="shown.length" class="space-y-2 p-3 sm:hidden">
          <div
            v-for="c in cPaged"
            :key="c.id"
            class="cursor-pointer rounded-[14px] border border-glass-line/70 bg-nv-1 p-3"
            @click="router.push(`/projects/${c.projectId}?tab=contract`)"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="truncate text-[13px] font-medium text-ink-1">{{ c.name }}</p>
                <p class="t-num mt-0.5 truncate text-[12px] text-ink-4">{{ c.code }}</p>
              </div>
              <GlassBadge :label="labelOf(CONTRACT_STATUS, c.status)" size="xs" />
            </div>
            <div class="mt-2 flex items-center justify-between gap-2">
              <p class="min-w-0 truncate text-[12px] text-ink-3">
                {{ c.customerName }} · {{ projName(c.projectId) }}
              </p>
              <p class="t-num shrink-0 text-[15px] font-semibold text-ink-1">{{ money(c.amount) }}</p>
            </div>
            <div class="mt-1 flex items-center justify-between gap-2">
              <p class="t-num text-[12px] text-ink-4">签订 {{ c.signDate }}</p>
              <GlassButton size="xs" variant="secondary" @click.stop="openPlan(c)">排回款</GlassButton>
            </div>
          </div>
        </div>
        <div v-if="shown.length" class="scroll-thin hidden overflow-x-auto sm:block">
          <table class="w-full min-w-[860px] text-[12px]">
            <thead>
              <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
                <th class="px-4 py-2.5">合同</th>
                <th class="px-4 py-2.5">项目</th>
                <th class="px-4 py-2.5">甲方</th>
                <th class="px-4 py-2.5 text-right">金额</th>
                <th class="px-4 py-2.5">签订</th>
                <th class="px-4 py-2.5">状态</th>
                <th class="px-4 py-2.5 text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="c in cPaged"
                :key="c.id"
                class="cursor-pointer border-b border-nv-line last:border-0 hover:bg-nv-1"
                @click="router.push(`/projects/${c.projectId}?tab=contract`)"
              >
                <td class="px-4 py-2.5">
                  <p class="text-ink-1">{{ c.name }}</p>
                  <p class="t-num text-[12px] text-ink-4">{{ c.code }}</p>
                </td>
                <td class="px-4 py-2.5 text-ink-2">
                  <div class="flex items-center gap-1.5">
                    <span class="min-w-0 truncate" :title="projName(c.projectId)">{{ projName(c.projectId) }}</span>
                    <DemoTag v-if="isDemoId(c.projectId)" compact />
                  </div>
                </td>
                <td class="px-4 py-2.5 text-ink-2">{{ c.customerName }}</td>
                <td class="t-num px-4 py-2.5 text-right font-medium text-ink-1">{{ money(c.amount) }}</td>
                <td class="t-num px-4 py-2.5 text-ink-3">{{ c.signDate }}</td>
                <td class="px-4 py-2.5"><GlassBadge :label="labelOf(CONTRACT_STATUS, c.status)" size="xs" /></td>
                <td class="px-4 py-2.5 text-right">
                  <GlassButton size="sm" variant="secondary" @click.stop="openPlan(c)">排回款</GlassButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </GlassCard>

      <GlassCard title="回款计划" padding="none" radius="xl">
        <GlassEmpty
          v-if="!ownPayments.length"
          text="暂无回款计划"
          hint="回款计划从合同拆出来：在下面「合同台账」点某份合同的「排回款」，或在项目详情 → 合同页签里加。"
        />
        <!-- 手机：回款计划卡片 -->
        <div v-if="ownPayments.length" class="space-y-2 p-3 sm:hidden">
          <div v-for="p in ownPayments" :key="p.id" class="rounded-[14px] border border-glass-line/70 bg-nv-1 p-3">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="truncate text-[13px] font-medium text-ink-1">{{ projName(p.projectId) }}</p>
                <p class="t-num mt-0.5 text-[12px]" :class="p.received < p.amount && p.planDate < new Date().toISOString().slice(0, 10) ? 'text-risk' : 'text-ink-4'">
                  计划 {{ p.planDate }}
                </p>
              </div>
              <GlassBadge :label="labelOf(PAYMENT_KIND, p.kind)" size="xs" :dot="false" />
            </div>
            <div class="mt-2 grid grid-cols-2 gap-2 text-[12px]">
              <div>
                <p class="text-ink-4">应收</p>
                <p class="t-num text-ink-1">{{ money(p.amount) }}</p>
              </div>
              <div>
                <p class="text-ink-4">已收</p>
                <p class="t-num" :class="p.received >= p.amount ? 'text-ok' : 'text-warn'">{{ money(p.received) }}</p>
              </div>
            </div>
            <details v-if="p.receipts?.length" class="mt-1.5 text-[12px]">
              <summary class="cursor-pointer text-accent">到账明细（{{ p.receipts.length }}）</summary>
              <div v-for="r in p.receipts" :key="r.id" class="mt-0.5 text-ink-3">
                {{ r.legacy ? '历史汇总 ' : '' }}{{ r.date || '待核对' }} {{ money(r.amount) }}
              </div>
            </details>
            <GlassButton
              v-if="canEdit('contract') && p.received < p.amount"
              size="xs"
              variant="secondary"
              class="mt-2"
              @click="openReceive(p)"
            >登记回款</GlassButton>
          </div>
        </div>
        <div v-if="ownPayments.length" class="scroll-thin hidden overflow-x-auto sm:block">
          <table class="w-full min-w-[720px] text-[12px]">
            <thead>
              <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
                <th class="px-4 py-2.5">项目</th>
                <th class="px-4 py-2.5">款项</th>
                <th class="px-4 py-2.5">计划日</th>
                <th class="px-4 py-2.5 text-right">应收</th>
                <th class="px-4 py-2.5 text-right">已收</th>
                <th class="w-[100px] px-4 py-2.5"></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in ownPayments" :key="p.id" class="border-b border-nv-line last:border-0 hover:bg-nv-1">
                <td class="px-4 py-2.5 text-ink-2">{{ projName(p.projectId) }}</td>
                <td class="px-4 py-2.5"><GlassBadge :label="labelOf(PAYMENT_KIND, p.kind)" size="xs" :dot="false" /></td>
                <td class="t-num px-4 py-2.5" :class="p.received < p.amount && p.planDate < new Date().toISOString().slice(0, 10) ? 'text-risk' : 'text-ink-3'">
                  {{ p.planDate }}
                </td>
                <td class="t-num px-4 py-2.5 text-right text-ink-1">{{ money(p.amount) }}</td>
                <td class="t-num px-4 py-2.5 text-right" :class="p.received >= p.amount ? 'text-ok' : 'text-warn'">{{ money(p.received) }}<details v-if="p.receipts?.length" class="text-xs"><summary class="cursor-pointer text-accent">到账明细</summary><div v-for="r in p.receipts" :key="r.id">{{ r.legacy ? '历史汇总 ' : '' }}{{ r.date || '待核对' }} {{ money(r.amount) }}</div></details></td>
                <td class="px-4 py-2.5 text-right">
                  <GlassButton v-if="can('contract.receive') && p.received < p.amount" size="sm" variant="secondary" @click.stop="openReceive(p)">登记回款</GlassButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <GlassPager
          :total="cTotal"
          :page="cPage"
          :per="cPer"
          @update:page="goCPage"
          @update:per="setCPer"
        />
      </GlassCard>
    </div>

    <!-- 排回款计划 -->
    <GlassSheet
      :open="planOpen"
      title="排回款计划"
      :subtitle="planCtx ? `${planCtx.name} · 合同额 ${money(planCtx.amount)}` : ''"
      @close="planOpen = false"
    >
      <div v-if="planCtx" class="space-y-3 px-5 pb-5">
        <div class="grid grid-cols-3 gap-2 rounded-xl bg-nv-1 px-3 py-2.5 text-center">
          <div>
            <p class="text-[12px] text-ink-4">合同额</p>
            <p class="t-num text-[13px] text-ink-1">{{ money(planCtx.amount) }}</p>
          </div>
          <div>
            <p class="text-[12px] text-ink-4">已排计划</p>
            <p class="t-num text-[13px] text-ink-2">{{ money(plannedOf(planCtx.id)) }}</p>
          </div>
          <div>
            <p class="text-[12px] text-ink-4">还能排</p>
            <p class="t-num text-[13px] text-warn">{{ money(Math.max(0, n2(planCtx.amount - plannedOf(planCtx.id)))) }}</p>
          </div>
        </div>
        <GlassInput
          :model-value="planForm.kind"
          label="款项类型"
          :options="PAYMENT_KIND.map((k) => ({ value: k.value, label: k.label }))"
          @update:model-value="(v) => (planForm.kind = String(v ?? 'progress'))"
        />
        <GlassInput v-model="planForm.amount" type="number" label="本期应收" placeholder="按合同节点填金额" />
        <GlassInput v-model="planForm.planDate" type="date" label="计划到账日" />
        <GlassInput v-model="planForm.remark" label="备注" placeholder="选填，如 主体封顶后 30 天" />
        <p v-if="planErr" class="text-[12px] text-risk">{{ planErr }}</p>
        <div class="flex items-center gap-2 pt-1">
          <GlassButton class="flex-1" variant="primary" :disabled="planSubmitting" @click="submitPlan">
            {{ planSubmitting ? '保存中…' : '保存计划' }}
          </GlassButton>
          <GlassButton variant="ghost" @click="planOpen = false">取消</GlassButton>
        </div>
        <p class="text-[12px] text-ink-4">
          回款计划按节点分期排；排好之后，在「回款计划」里点「登记回款」记录实际到账，可分批收。
        </p>
      </div>
    </GlassSheet>

    <!-- 选择要登记的款项：从顶部入口进来，先挑一笔计划 -->
    <GlassSheet :open="pickOpen" title="选择要登记的款项" subtitle="按计划日排序，点一行继续填实际到账" @close="pickOpen = false">
      <div class="space-y-2 px-5 pb-5">
        <button
          v-for="p in openPlans"
          :key="p.id"
          type="button"
          class="flex w-full items-center justify-between gap-3 rounded-xl border border-glass-line bg-nv-1 px-3 py-2.5 text-left transition hover:border-accent/40 hover:bg-nv-2"
          @click="openReceive(p)"
        >
          <span class="min-w-0">
            <span class="block truncate text-[13px] text-ink-1">{{ projName(p.projectId) }}</span>
            <span class="mt-0.5 block text-[12px] text-ink-4">{{ labelOf(PAYMENT_KIND, p.kind) }} · 计划日 {{ p.planDate }}</span>
          </span>
          <span class="shrink-0 text-right">
            <span class="t-num block text-[13px] text-ink-1">{{ money(n2(p.amount - p.received)) }}</span>
            <span class="block text-[12px] text-ink-4">待收 / 应收 {{ money(p.amount) }}</span>
          </span>
        </button>
        <p v-if="!openPlans.length" class="py-4 text-center text-[12px] text-ink-4">没有待收款项</p>
      </div>
    </GlassSheet>

    <!-- 登记回款 -->
    <GlassSheet :open="payOpen" title="登记回款" :subtitle="paying ? `${projName(paying.projectId)} · 计划日 ${paying.planDate}` : ''" @close="payOpen = false">
      <div v-if="paying" class="space-y-3 px-5 pb-5">
        <div class="grid grid-cols-3 gap-2 rounded-xl bg-nv-1 px-3 py-2.5 text-center">
          <div>
            <p class="text-[12px] text-ink-4">应收</p>
            <p class="t-num text-[13px] text-ink-1">{{ money(paying.amount) }}</p>
          </div>
          <div>
            <p class="text-[12px] text-ink-4">已收</p>
            <p class="t-num text-[13px] text-ok">{{ money(paying.received) }}</p>
          </div>
          <div>
            <p class="text-[12px] text-ink-4">剩余</p>
            <p class="t-num text-[13px] text-warn">{{ money(n2(paying.amount - paying.received)) }}</p>
          </div>
        </div>
        <GlassInput v-model="payForm.amount" type="number" label="本次回款金额" placeholder="可只收一部分" />
        <GlassInput v-model="payForm.date" type="date" label="到账日期" />
        <GlassInput v-model="payForm.remark" label="备注" placeholder="选填，如 转账 / 承兑 / 现金" />
        <p v-if="payErr" class="text-[12px] text-risk">{{ payErr }}</p>
        <div class="flex items-center gap-2 pt-1">
          <GlassButton class="flex-1" :disabled="paySubmitting" @click="submitReceive">
            <Wallet class="h-4 w-4" />{{ paySubmitting ? '提交中…' : '确认登记' }}
          </GlassButton>
          <GlassButton variant="ghost" @click="payOpen = false">取消</GlassButton>
        </div>
        <p class="text-[12px] text-ink-4">登记后会写进该笔回款计划，并自动重算项目回款进度。</p>
      </div>
    </GlassSheet>
  </div>
</template>
