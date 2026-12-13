/**
 * 库存统计报表面板
 *
 * 从 MaterialsView 抽出的独立面板：多维筛选（关键字/项目/供应商/类型/日期）+ 四张汇总卡
 * + 按类型/供应商/项目聚合 + 明细流水表 + Excel 导出。
 * 面板自己维护筛选状态，父级只提供数据源（流水、物料、供应商、采购单）。
 */
<script setup lang="ts">
import { computed, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSelectMenu from '@/components/glass/GlassSelectMenu.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import { Download, RotateCcw, Search } from '@lucide/vue'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { usePermission } from '@/composables/usePermission'
import { STOCK_TX_TYPE, labelOf } from '@/constants'
import { exportReport, type FilterItem } from '@/utils/exporters'
import { money, n2 } from '@/utils'
import type { Contact, Material, PurchaseOrder, StockTransaction, StockTxType } from '@/models'

const props = defineProps<{
  txs: StockTransaction[]
  materials: Material[]
  contacts: Contact[]
  orders: PurchaseOrder[]
  loading?: boolean
  /** 当前顶部选中的项目（只用于导出备注文案） */
  projectId?: string
  operatorName?: string
}>()

const emit = defineEmits<{ 'open-doc': [row: StockTransaction]; attach: [row: StockTransaction] }>()

const toast = useToast()
const { canEdit } = usePermission()
const { projOptions } = useLookups()

const PROJ_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const supplierOptions = computed(() => [
  { value: '', label: '全部供应商' },
  ...props.contacts.filter((c) => c.category === 'supplier').map((c: Contact) => ({ value: c.id, label: c.name })),
])
const typeOptions = computed(() => [{ value: '', label: '全部类型' }, ...STOCK_TX_TYPE.map((s) => ({ value: s.value, label: s.label }))])

const matMap = computed(() => new Map(props.materials.map((m) => [m.id, m])))
const contactMap = computed(() => new Map(props.contacts.map((c) => [c.id, c])))
const orderMap = computed(() => new Map(props.orders.map((o) => [o.id, o])))

function matName(id?: string): string {
  return (id && matMap.value.get(id)?.name) || '—'
}
function supplierName(id?: string): string {
  return (id && contactMap.value.get(id)?.name) || '—'
}
function projName(id?: string): string {
  return PROJ_OPTS.value.find((o) => o.value === id)?.label ?? '—'
}
function orderCode(id?: string): string {
  if (!id) return '—'
  return orderMap.value.get(id)?.code ?? id
}
function txTone(t: StockTxType) {
  return t === 'in' || t === 'return' ? ('ok' as const) : t === 'issue' ? ('warn' as const) : ('risk' as const)
}

/* ------------------------------ 筛选状态 ------------------------------ */
const repKeyword = ref('')
const repProject = ref('')
const repSupplier = ref('')
const repType = ref<StockTxType | ''>('')
const repFrom = ref('')
const repTo = ref('')

const reportTxs = computed<StockTransaction[]>(() =>
  props.txs.filter((t) => {
    if (repKeyword.value) {
      const kw = repKeyword.value.toLowerCase()
      const hay = [matName(t.materialId), labelOf(STOCK_TX_TYPE, t.type), supplierName(t.supplierId), projName(t.projectId), t.operator ?? '']
        .join(' ')
        .toLowerCase()
      if (!hay.includes(kw)) return false
    }
    if (repProject.value && t.projectId !== repProject.value) return false
    if (repSupplier.value && t.supplierId !== repSupplier.value) return false
    if (repType.value && t.type !== repType.value) return false
    if (repFrom.value && t.date < repFrom.value) return false
    if (repTo.value && t.date > repTo.value) return false
    return true
  }),
)

const typeAgg = computed(() =>
  (['in', 'out', 'issue', 'return'] as StockTxType[]).map((type) => {
    const items = reportTxs.value.filter((t) => t.type === type)
    return {
      type,
      label: labelOf(STOCK_TX_TYPE, type),
      tone: txTone(type),
      qty: items.reduce((a, t) => a + t.quantity, 0),
      amount: items.reduce((a, t) => a + t.quantity * t.unitPrice, 0),
    }
  }),
)

function groupBy(pick: (t: StockTransaction) => string | undefined, name: (id: string) => string) {
  const map = new Map<string, { name: string; qty: number; amount: number }>()
  for (const t of reportTxs.value) {
    const key = pick(t)
    if (!key) continue
    const cur = map.get(key) ?? { name: name(key), qty: 0, amount: 0 }
    cur.qty += t.quantity
    cur.amount += t.quantity * t.unitPrice
    map.set(key, cur)
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount)
}

const supplierAgg = computed(() => groupBy((t) => t.supplierId, supplierName))
const projectAgg = computed(() => groupBy((t) => t.projectId, projName))

const reportTotals = computed(() => ({
  qty: reportTxs.value.reduce((a, t) => a + t.quantity, 0),
  amount: reportTxs.value.reduce((a, t) => a + t.quantity * t.unitPrice, 0),
  inAmount: reportTxs.value.filter((t) => t.type === 'in').reduce((a, t) => a + t.quantity * t.unitPrice, 0),
  byPurchase: reportTxs.value.filter((t) => t.purchaseOrderId).reduce((a, t) => a + t.quantity, 0),
}))

const reportColumns = [
  { key: 'material', label: '物料' },
  { key: 'type', label: '类型' },
  { key: 'date', label: '日期' },
  { key: 'quantity', label: '数量', align: 'right' as const },
  { key: 'unitPrice', label: '单价', align: 'right' as const },
  { key: 'amount', label: '金额', align: 'right' as const },
  { key: 'supplier', label: '供应商' },
  { key: 'project', label: '项目' },
  { key: 'operator', label: '经办' },
  { key: 'source', label: '来源单据' },
]

function reportFilters(): FilterItem[] {
  const f: FilterItem[] = []
  if (repKeyword.value) f.push({ label: '关键字', value: repKeyword.value })
  if (repProject.value) f.push({ label: '项目', value: projName(repProject.value) })
  if (repSupplier.value) f.push({ label: '供应商', value: supplierName(repSupplier.value) })
  if (repType.value) f.push({ label: '流水类型', value: labelOf(STOCK_TX_TYPE, repType.value as StockTxType) })
  if (repFrom.value || repTo.value) f.push({ label: '业务日期', value: `${repFrom.value || '不限'} 至 ${repTo.value || '不限'}` })
  return f
}

async function doReportExport() {
  if (!reportTxs.value.length) {
    toast.warn('当前筛选条件下没有流水数据可导出')
    return
  }
  const filename = await exportReport({
    meta: {
      title: '库存流水统计',
      filters: reportFilters(),
      remark: `当前项目 ${props.projectId ? projName(props.projectId) : '全部'} · 导出人 ${props.operatorName || '系统'}`,
    },
    rows: reportTxs.value.map((t) => ({
      物料: matName(t.materialId),
      类型: labelOf(STOCK_TX_TYPE, t.type),
      日期: t.date,
      数量: (t.type === 'in' || t.type === 'return' ? '+' : '-') + String(t.quantity),
      单价: t.unitPrice,
      金额: n2(t.quantity * t.unitPrice),
      供应商: supplierName(t.supplierId),
      项目: projName(t.projectId),
      领用人: t.employeeName || '',
      出库去向: t.toWhere || '',
      经办人: t.operator || '',
      采购单: t.purchaseOrderId ? orderCode(t.purchaseOrderId) : '—',
      备注: t.remark || '',
    })),
    summary: [
      { 项目: '流水条数', 值: reportTxs.value.length },
      { 项目: '总数量', 值: reportTotals.value.qty },
      { 项目: '总金额', 值: money(reportTotals.value.amount, true) },
      { 项目: '进货金额', 值: money(reportTotals.value.inAmount, true) },
      { 项目: '采购到货入库数量', 值: reportTotals.value.byPurchase },
    ],
  })
  toast.ok('已导出', filename)
}

function resetReport() {
  repKeyword.value = ''
  repProject.value = ''
  repSupplier.value = ''
  repType.value = ''
  repFrom.value = ''
  repTo.value = ''
}

defineExpose({ reportTxs })
</script>

<template>
  <div>
    <!-- 多维筛选工具条 -->
    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[180px] flex-1">
          <GlassInput v-model="repKeyword" size="sm" type="search" placeholder="搜索物料 / 类型 / 供应商 / 经办">
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassInput v-model="repType" size="sm" :options="typeOptions" class="max-w-[130px]" />
        <GlassSelectMenu
          :model-value="repSupplier"
          label="供应商"
          :options="supplierOptions"
          :width="320"
          searchable
          class="max-w-[210px]"
          @update:model-value="(v) => (repSupplier = v as string)"
        />
        <GlassSelectMenu
          :model-value="repProject"
          label="项目"
          :options="PROJ_OPTS.filter((o) => o.value)"
          :width="340"
          searchable
          class="max-w-[230px]"
          @update:model-value="(v) => (repProject = v as string)"
        />
        <GlassButton size="xs" variant="ghost" @click="resetReport"><RotateCcw class="h-3.5 w-3.5" />重置</GlassButton>
        <GlassButton size="sm" variant="secondary" @click="doReportExport"><Download class="h-3.5 w-3.5" />导出 Excel</GlassButton>
      </div>
      <div class="mt-2.5 flex flex-wrap items-center gap-2.5">
        <span class="text-[12px] text-ink-3">业务日期</span>
        <GlassInput v-model="repFrom" type="date" size="sm" class="max-w-[150px]" />
        <span class="text-[12px] text-ink-4">至</span>
        <GlassInput v-model="repTo" type="date" size="sm" class="max-w-[150px]" />
        <span class="ml-auto text-[12px] text-ink-3">共 {{ reportTxs.length }} 条流水</span>
      </div>
    </GlassCard>

    <!-- 汇总卡 -->
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="流水总量" :value="reportTotals.qty" tone="accent" hint="筛选范围内数量合计" />
      <GlassStat label="流水总额" :value="money(reportTotals.amount, true)" tone="teal" hint="按数量×单价估算" />
      <GlassStat label="进货金额" :value="money(reportTotals.inAmount, true)" tone="ok" hint="其中进货类金额" />
      <GlassStat label="采购到货入库" :value="reportTotals.byPurchase" unit="件" tone="violet" hint="由采购单自动入库数量" />
    </div>

    <!-- 按类型 -->
    <GlassCard title="按流水类型汇总" padding="lg" class="mt-3">
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div v-for="a in typeAgg" :key="a.type" class="rounded-[16px] bg-nv-1 px-3.5 py-3">
          <div class="flex items-center justify-between">
            <GlassBadge :label="a.label" :tone="a.tone" size="xs" />
            <span class="t-num text-[12px] text-ink-3">{{ (a.type === 'in' || a.type === 'return' ? '+' : '-') + a.qty }}</span>
          </div>
          <p class="t-num mt-1.5 text-[15px] font-semibold text-ink-1">{{ money(a.amount, true) }}</p>
          <p class="text-[12px] text-ink-4">金额</p>
        </div>
      </div>
    </GlassCard>

    <!-- 按供应商 / 按项目 -->
    <div class="mt-3 grid gap-3 lg:grid-cols-2">
      <GlassCard title="按供应商汇总" padding="lg">
        <GlassEmpty v-if="!supplierAgg.length" text="无供应商维度数据" />
        <ul v-else class="space-y-2">
          <li v-for="s in supplierAgg" :key="s.name" class="flex items-center justify-between rounded-[16px] bg-nv-1 px-3.5 py-2.5">
            <span class="text-[13px] text-ink-1">{{ s.name }}</span>
            <span class="t-num text-[12.5px] text-ink-2">{{ s.qty }} 件 · {{ money(s.amount, true) }}</span>
          </li>
        </ul>
      </GlassCard>
      <GlassCard title="按项目汇总" padding="lg">
        <GlassEmpty v-if="!projectAgg.length" text="无项目维度数据" />
        <ul v-else class="space-y-2">
          <li v-for="s in projectAgg" :key="s.name" class="flex items-center justify-between rounded-[16px] bg-nv-1 px-3.5 py-2.5">
            <span class="text-[13px] text-ink-1">{{ s.name }}</span>
            <span class="t-num text-[12.5px] text-ink-2">{{ s.qty }} 件 · {{ money(s.amount, true) }}</span>
          </li>
        </ul>
      </GlassCard>
    </div>

    <!-- 明细流水 -->
    <GlassCard padding="sm" class="mb-3 mt-3">
      <span class="text-[13px] font-medium text-ink-1">流水明细（{{ reportTxs.length }} 条）</span>
    </GlassCard>
    <CrudTable :columns="reportColumns" :rows="reportTxs" :loading="loading" :row-key="(r) => r.id" empty-text="暂无流水">
      <template #row="{ row }">
        <td class="px-4 py-3"><span class="font-medium text-ink-1">{{ matName(row.materialId) }}</span></td>
        <td class="px-4 py-3"><GlassBadge :label="labelOf(STOCK_TX_TYPE, row.type)" :tone="txTone(row.type)" size="xs" /></td>
        <td class="px-4 py-3 text-ink-2">{{ row.date }}</td>
        <td class="t-num px-4 py-3 text-right">
          <span class="font-semibold" :class="row.type === 'in' || row.type === 'return' ? 'text-ok' : 'text-risk'">
            {{ row.type === 'in' || row.type === 'return' ? '+' : '-' }}{{ row.quantity }}
          </span>
        </td>
        <td class="t-num px-4 py-3 text-right text-ink-2">{{ money(row.unitPrice) }}</td>
        <td class="t-num px-4 py-3 text-right text-ink-1">{{ money(row.quantity * row.unitPrice) }}</td>
        <td class="px-4 py-3 text-ink-2">{{ supplierName(row.supplierId) }}</td>
        <td class="px-4 py-3 text-ink-2">{{ projName(row.projectId) }}</td>
        <td class="px-4 py-3 text-ink-2">{{ row.operator || '—' }}</td>
        <td class="px-4 py-3">
          <button v-if="row.docCode" type="button" class="text-[12px] font-medium text-accent hover:opacity-70" @click.stop="emit('open-doc', row)">{{ row.docCode }}</button>
          <span v-else class="inline-flex items-center gap-1.5">
            <span class="text-[12px] text-ink-4">历史手工流水</span>
            <button v-if="canEdit('material')" type="button" class="text-[12px] text-accent hover:opacity-70" @click.stop="emit('attach', row)">补挂单据</button>
          </span>
        </td>
      </template>
    </CrudTable>
  </div>
</template>