<script setup lang="ts">
/** 合同回款全局视图：合同台账 + 回款计划 + 客户维度汇总 + 多维筛选 + Excel 导出 */
import { computed, onMounted, ref } from 'vue'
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
import { contractService, paymentService } from '@/services/contractService'
import { customerService } from '@/services/customerService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useReportFilter } from '@/composables/useReportFilter'
import { usePermission } from '@/composables/usePermission'
import { useAppStore } from '@/stores/app'
import { CONTRACT_STATUS, PAYMENT_KIND, labelOf } from '@/constants'
import { money, n2 } from '@/utils'
import type { Contract, Payment } from '@/models'
import { Download, RefreshCw, RotateCcw, Search } from '@lucide/vue'

const router = useRouter()
const app = useAppStore()
const { projName, projOptions } = useLookups()
const toast = useToast()
const { canEdit } = usePermission()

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
  contracts.value = c.sort((a, b) => b.signDate.localeCompare(a.signDate))
  payments.value = p.sort((a, b) => a.planDate.localeCompare(b.planDate))
  loading.value = false
}
onMounted(load)

/** 筛选后展示的合同：与项目下拉叠加 */
const shown = computed(() => {
  const list = report.filtered.value
  return sel.value ? list.filter((c) => c.projectId === sel.value) : list
})

const ownPayments = computed(() => {
  const ids = new Set(shown.value.map((c) => c.id))
  return payments.value.filter((p) => ids.has(p.contractId))
})

const totalAmount = computed(() => n2(shown.value.reduce((a, c) => a + c.amount, 0)))
const totalReceived = computed(() => n2(ownPayments.value.reduce((a, p) => a + p.received, 0)))
const totalPlan = computed(() => n2(ownPayments.value.reduce((a, p) => a + p.amount, 0)))
const overdue = computed(() =>
  ownPayments.value.filter((p) => p.received < p.amount && p.planDate < new Date().toISOString().slice(0, 10)),
)

async function syncCustomers() {
  const n = await customerService.syncFromProjects()
  toast.ok(n ? `已同步 ${n} 个客户` : '客户已全部同步')
}

async function receive(p: Payment) {
  const rest = n2(p.amount - p.received)
  if (rest <= 0) return
  await paymentService.receive(p.id, rest)
  toast.ok('已登记收款', money(rest))
  await load()
}

const STATUS_OPTS = [{ value: '', label: '全部状态' }, ...CONTRACT_STATUS.map((s) => ({ value: s.value, label: s.label }))]

/* ----------------------------- 导出 ----------------------------- */
function doExport() {
  if (!shown.value.length) {
    toast.warn('当前筛选条件下没有合同数据可导出')
    return
  }
  const filename = report.exportToExcel(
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
          未回款: totalPlan.value - totalReceived.value,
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
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 pb-6 sm:px-1">
    <PageHeader title="合同与回款" :subtitle="`合同台账 · 回款计划 · 应收跟踪 · 当前筛选 ${shown.length} 份`">
      <template #actions>
        <GlassButton v-if="canEdit('contract')" size="sm" variant="secondary" @click="doExport">
          <Download class="h-3.5 w-3.5" />导出 Excel
        </GlassButton>
        <GlassButton v-if="canEdit('contract')" size="sm" variant="ghost" @click="syncCustomers">
          <RefreshCw class="h-3.5 w-3.5" />同步客户
        </GlassButton>
      </template>
    </PageHeader>

    <section class="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <GlassStat label="合同总额" :value="money(totalAmount, true)" tone="accent" />
      <GlassStat label="已回款" :value="money(totalReceived, true)" tone="ok" />
      <GlassStat label="未回款" :value="money(totalPlan - totalReceived, true)" tone="warn" />
      <GlassStat label="逾期未收" :value="String(overdue.length)" unit="笔" hint="已过计划收款日" tone="risk" />
    </section>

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
        <span class="text-[11.5px] text-ink-3">签订日期</span>
        <GlassInput
          :model-value="report.getDateRange('signDate')[0]"
          type="date"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('signDate', [String(v ?? ''), report.getDateRange('signDate')[1]])"
        />
        <span class="text-[11.5px] text-ink-4">至</span>
        <GlassInput
          :model-value="report.getDateRange('signDate')[1]"
          type="date"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('signDate', [report.getDateRange('signDate')[0], String(v ?? '')])"
        />
        <GlassButton size="xs" variant="ghost" @click="report.reset">
          <RotateCcw class="h-3.5 w-3.5" />重置筛选
        </GlassButton>
        <span class="ml-auto text-[11.5px] text-ink-3">共 {{ shown.length }} / {{ contracts.length }} 份</span>
      </div>
    </GlassCard>

    <GlassSkeleton v-if="loading" :lines="6" />

    <div v-else class="space-y-3">
      <GlassCard title="合同台账" padding="none" radius="xl">
        <GlassEmpty v-if="!shown.length" text="暂无合同" hint="可在项目详情「合同」页签中登记" />
        <div v-else class="scroll-thin overflow-x-auto">
          <table class="w-full min-w-[760px] text-[12.5px]">
            <thead>
              <tr class="border-b border-glass-line text-left text-[11.5px] text-ink-3">
                <th class="px-4 py-2.5">合同</th>
                <th class="px-4 py-2.5">项目</th>
                <th class="px-4 py-2.5">甲方</th>
                <th class="px-4 py-2.5 text-right">金额</th>
                <th class="px-4 py-2.5">签订</th>
                <th class="px-4 py-2.5">状态</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="c in shown"
                :key="c.id"
                class="cursor-pointer border-b border-nv-line last:border-0 hover:bg-nv-1"
                @click="router.push(`/projects/${c.projectId}?tab=contract`)"
              >
                <td class="px-4 py-2.5">
                  <p class="text-ink-1">{{ c.name }}</p>
                  <p class="t-num text-[11px] text-ink-4">{{ c.code }}</p>
                </td>
                <td class="px-4 py-2.5 text-ink-2">{{ projName(c.projectId) }}</td>
                <td class="px-4 py-2.5 text-ink-2">{{ c.customerName }}</td>
                <td class="t-num px-4 py-2.5 text-right font-medium text-ink-1">{{ money(c.amount) }}</td>
                <td class="t-num px-4 py-2.5 text-ink-3">{{ c.signDate }}</td>
                <td class="px-4 py-2.5"><GlassBadge :label="labelOf(CONTRACT_STATUS, c.status)" size="xs" /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </GlassCard>

      <GlassCard title="回款计划" padding="none" radius="xl">
        <GlassEmpty v-if="!ownPayments.length" text="暂无回款计划" />
        <div v-else class="scroll-thin overflow-x-auto">
          <table class="w-full min-w-[720px] text-[12.5px]">
            <thead>
              <tr class="border-b border-glass-line text-left text-[11.5px] text-ink-3">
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
                <td class="t-num px-4 py-2.5 text-right" :class="p.received >= p.amount ? 'text-ok' : 'text-warn'">{{ money(p.received) }}</td>
                <td class="px-4 py-2.5 text-right">
                  <GlassButton v-if="canEdit('contract') && p.received < p.amount" size="sm" variant="secondary" @click.stop="receive(p)">收款</GlassButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </GlassCard>
    </div>
  </div>
</template>
