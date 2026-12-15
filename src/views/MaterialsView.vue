<script setup lang="ts">
/** 库存管理（ERP 式进销存）：库存看板 + 进货 / 出库 / 领用 / 返库流水 + SKU 完整生命周期 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useReportFilter } from '@/composables/useReportFilter'
import { usePermission } from '@/composables/usePermission'
import { useNewIntent } from '@/composables/useNewIntent'
import { materialService } from '@/services/materialService'
import { purchaseService } from '@/services/purchaseService'
import { contactService } from '@/services/contactService'
import { employeeService } from '@/services/employeeService'
import { STOCK_TX_TYPE, labelOf } from '@/constants'
import { money, TODAY, n2 } from '@/utils'
import { exportReport, type FilterItem } from '@/utils/exporters'
import type { Contact, Employee, Material, PurchaseOrder, StockTransaction, StockTxType } from '@/models'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Download,
  History,
  RotateCcw,
  Search,
  Trash2,
  Undo2,
  UserCheck,
} from '@lucide/vue'

const app = useAppStore()
const { projOptions, empOptions } = useLookups()
const toast = useToast()
const { canEdit } = usePermission()

/** 当前项目（与全局 store 双向绑定，用于项目筛选） */
const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})

const materials = ref<Material[]>([])
const contacts = ref<Contact[]>([])
const employees = ref<Employee[]>([])
const txs = ref<StockTransaction[]>([])
const orders = ref<PurchaseOrder[]>([])
const orderMap = computed(() => new Map(orders.value.map((o) => [o.id, o])))
const ov = ref<{ sku: number; quantity: number; value: number; low: number }>({ sku: 0, quantity: 0, value: 0, low: 0 })
const loading = ref(false)

const contactMap = computed(() => new Map(contacts.value.map((c) => [c.id, c])))
const empMap = computed(() => new Map(employees.value.map((e) => [e.id, e])))
const matMap = computed(() => new Map(materials.value.map((m) => [m.id, m])))
const supplierOptions = computed(() =>
  contacts.value
    .filter((c) => c.category === 'supplier' || c.category === 'vendor')
    .map((c) => ({ value: c.id, label: c.name })),
)
const matOptions = computed(() =>
  materials.value.map((m) => ({ value: m.id, label: `${m.name}（${[m.brand, m.spec].filter(Boolean).join(' ') || '—'}）` })),
)
function supplierName(id?: string): string {
  if (!id) return '—'
  return contactMap.value.get(id)?.name ?? id
}
function empName(id?: string): string {
  if (!id) return '—'
  return empMap.value.get(id)?.name ?? id
}
function matName(id?: string): string {
  if (!id) return '—'
  return matMap.value.get(id)?.name ?? id
}
function projName(id?: string): string {
  if (!id) return '—'
  return projOptions().find((p) => p.value === id)?.label ?? id
}
function txTone(t: StockTxType) {
  return (STOCK_TX_TYPE.find((s) => s.value === t)?.tone ?? 'ok') as
    | 'ok'
    | 'warn'
    | 'risk'
    | 'accent'
    | 'violet'
    | 'teal'
    | 'idle'
    | 'pink'
    | 'indigo'
}

/* ----------------------------- 模块切换 ----------------------------- */
const module = ref<'board' | StockTxType | 'report'>('board')
const MODULE_OPTS = [
  { value: 'board', label: '库存看板' },
  { value: 'in', label: '进货记录' },
  { value: 'out', label: '出库记录' },
  { value: 'issue', label: '领用记录' },
  { value: 'return', label: '返库记录' },
]

/* ----------------------------- 看板筛选 + 导出 ----------------------------- */
const report = useReportFilter<Material>({
  title: '物资库存',
  source: () => materials.value,
  keyword: (row, kw) => [row.name, row.category, row.spec, row.code, row.brand].some((v) => (v ?? '').toLowerCase().includes(kw)),
  predicates: [
    { key: 'category', field: 'category', label: '类别', type: 'text' },
    { key: 'brand', field: 'brand', label: '品牌', type: 'text' },
    { key: 'supplierId', field: 'supplierId', label: '供应商' },
    { key: 'projectId', field: 'projectId', label: '所属项目' },
    {
      key: 'stockLevel',
      field: 'stock' as keyof Material & string,
      label: '库存状态',
      match: (row, v) => {
        if (!v) return true
        const low = row.stock <= row.safeStock
        if (v === 'low') return low
        if (v === 'ok') return !low
        return true
      },
    },
  ],
})
const filtered = report.filtered

/* ----------------------------- 统计报表：多维筛选 + 聚合 + 导出 ----------------------------- */
const repKeyword = ref('')
const repProject = ref('')
const repSupplier = ref('')
const repType = ref<StockTxType | ''>('')
const repFrom = ref('')
const repTo = ref('')

/** 按 关键字 / 项目 / 供应商 / 类型 / 业务日期 过滤的流水 */
const reportTxs = computed<StockTransaction[]>(() =>
  txs.value.filter((t) => {
    if (repKeyword.value) {
      const kw = repKeyword.value.toLowerCase()
      const hay = [matName(t.materialId), labelOf(STOCK_TX_TYPE, t.type), supplierName(t.supplierId), projName(t.projectId), t.operator ?? '']
        .join(' ').toLowerCase()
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

/** 按流水类型汇总（数量 + 金额） */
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

/** 按供应商汇总（仅进货类带 supplierId） */
const supplierAgg = computed(() => {
  const map = new Map<string, { name: string; qty: number; amount: number }>()
  for (const t of reportTxs.value) {
    if (!t.supplierId) continue
    const cur = map.get(t.supplierId) ?? { name: supplierName(t.supplierId), qty: 0, amount: 0 }
    cur.qty += t.quantity
    cur.amount += t.quantity * t.unitPrice
    map.set(t.supplierId, cur)
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount)
})

/** 按项目汇总 */
const projectAgg = computed(() => {
  const map = new Map<string, { name: string; qty: number; amount: number }>()
  for (const t of reportTxs.value) {
    if (!t.projectId) continue
    const cur = map.get(t.projectId) ?? { name: projName(t.projectId), qty: 0, amount: 0 }
    cur.qty += t.quantity
    cur.amount += t.quantity * t.unitPrice
    map.set(t.projectId, cur)
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount)
})

const reportTotals = computed(() => ({
  qty: reportTxs.value.reduce((a, t) => a + t.quantity, 0),
  amount: reportTxs.value.reduce((a, t) => a + t.quantity * t.unitPrice, 0),
  inAmount: reportTxs.value.filter((t) => t.type === 'in').reduce((a, t) => a + t.quantity * t.unitPrice, 0),
  byPurchase: reportTxs.value.filter((t) => t.purchaseOrderId).reduce((a, t) => a + t.quantity, 0),
}))

const typeOptions = computed(() => [{ value: '', label: '全部类型' }, ...STOCK_TX_TYPE.map((s) => ({ value: s.value, label: s.label }))])
const purchaseOptions = computed(() => orders.value.map((o) => ({ value: o.id, label: `${o.code} · ${o.supplierName}` })))
function orderCode(id?: string): string {
  if (!id) return '—'
  return orderMap.value.get(id)?.code ?? id
}

function reportFilters(): FilterItem[] {
  const f: FilterItem[] = []
  if (repKeyword.value) f.push({ label: '关键字', value: repKeyword.value })
  if (repProject.value) f.push({ label: '项目', value: projName(repProject.value) })
  if (repSupplier.value) f.push({ label: '供应商', value: supplierName(repSupplier.value) })
  if (repType.value) f.push({ label: '流水类型', value: labelOf(STOCK_TX_TYPE, repType.value as StockTxType) })
  if (repFrom.value || repTo.value) f.push({ label: '业务日期', value: `${repFrom.value || '不限'} 至 ${repTo.value || '不限'}` })
  return f
}

function doReportExport() {
  if (!reportTxs.value.length) {
    toast.warn('当前筛选条件下没有流水数据可导出')
    return
  }
  const filename = exportReport({
    meta: {
      title: '库存流水统计',
      filters: reportFilters(),
      remark: `当前项目 ${pid.value ? projName(pid.value) : '全部'} · 导出人 ${app.settings.operatorName || '系统'}`,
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
  { key: 'purchaseOrder', label: '采购单' },
]

const columns = [
  { key: 'name', label: '名称' },
  { key: 'category', label: '类别' },
  { key: 'spec', label: '规格' },
  { key: 'stock', label: '库存', align: 'right' as const },
  { key: 'safeStock', label: '安全库存', align: 'right' as const },
  { key: 'unitPrice', label: '单价', align: 'right' as const },
  { key: 'value', label: '库存价值', align: 'right' as const },
  { key: 'supplier', label: '供应商' },
  { key: 'op', label: '操作' },
]

const PROJ_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])

const STOCK_LEVEL_OPTS = [
  { value: '', label: '全部库存' },
  { value: 'low', label: '库存不足' },
  { value: 'ok', label: '库存正常' },
]

/* ----------------------------- 流水面板（进货 / 出库 / 领用 / 返库） ----------------------------- */
const panelTxs = computed(() => (module.value === 'board' ? [] : txs.value.filter((t) => t.type === module.value)))
const panelColumns = [
  { key: 'material', label: '物料' },
  { key: 'date', label: '时间' },
  { key: 'quantity', label: '数量', align: 'right' as const },
  { key: 'counterpart', label: '去向 / 领用人' },
  { key: 'operator', label: '经办人' },
  { key: 'remark', label: '备注' },
  { key: 'op', label: '操作' },
]

/* ----------------------------- 数据加载 ----------------------------- */
async function load() {
  loading.value = true
  const [mats, cts, emps, o, allTx, pos] = await Promise.all([
    materialService.list(),
    contactService.list(),
    employeeService.list(),
    materialService.overview(),
    materialService.transactions(),
    purchaseService.list(),
  ])
  materials.value = mats
  contacts.value = cts
  employees.value = emps
  ov.value = { sku: o.sku, quantity: o.quantity, value: o.value, low: o.low }
  txs.value = allTx
  orders.value = pos
  loading.value = false
}
onMounted(load)

useNewIntent({
  in: () => toast.info('请选择物料', '在「库存看板」点击对应行的「进货」按钮录入'),
  out: () => toast.info('请选择物料', '在「库存看板」点击对应行的「出库」按钮录入'),
  issue: () => toast.info('请选择物料', '在「库存看板」点击对应行的「领用」按钮录入'),
  return: () => toast.info('请选择物料', '在「库存看板」点击对应行的「返库」按钮录入'),
})

/* ----------------------------- 进货 / 出库 / 领用 / 返库 ----------------------------- */
const txOpen = ref(false)
const txMaterial = ref<Material | null>(null)
const txForm = ref<Partial<StockTransaction>>({})
function openTx(m: Material, type: StockTxType) {
  txMaterial.value = m
  txForm.value = {
    type,
    quantity: 1,
    unitPrice: m.unitPrice,
    projectId: pid.value || '',
    operator: app.settings.operatorName || '',
    date: TODAY(),
    remark: '',
    toWhere: '',
    employeeId: '',
    purchaseOrderId: '',
  }
  txOpen.value = true
}

/** 进货弹窗选中关联采购单：自动带入供应商与来源备注（仅作来源追溯，不重复触发自动入库） */
function onPickPurchase(v: unknown) {
  const id = String(v ?? '')
  txForm.value.purchaseOrderId = id
  const o = orderMap.value.get(id)
  if (o) {
    txForm.value.supplierId = o.supplierId || ''
    if (!txForm.value.remark) txForm.value.remark = `关联采购单 ${o.code}`
  }
}

async function saveTx() {
  if (!txMaterial.value) return
  const f = txForm.value
  if (!f.quantity || Number(f.quantity) <= 0) {
    toast.warn('请填写有效数量')
    return
  }
  if (f.type === 'out' && !f.toWhere?.trim() && !f.projectId) {
    toast.warn('请填写出库去向或关联项目')
    return
  }
  if (f.type === 'issue' && !f.employeeId) {
    toast.warn('请选择领用人')
    return
  }
  await materialService.addTx({
    materialId: txMaterial.value.id,
    type: f.type as StockTxType,
    quantity: Number(f.quantity),
    unitPrice: Number(f.unitPrice ?? 0),
    projectId: f.projectId || undefined,
    operator: f.operator ?? '',
    date: f.date ?? TODAY(),
    remark: f.remark,
    toWhere: f.type === 'out' ? f.toWhere || undefined : undefined,
    employeeId: f.type === 'issue' ? f.employeeId || undefined : undefined,
    employeeName: f.type === 'issue' && f.employeeId ? empName(f.employeeId) : undefined,
    purchaseOrderId: f.type === 'in' ? f.purchaseOrderId || undefined : undefined,
  })
  toast.ok(labelOf(STOCK_TX_TYPE, f.type as StockTxType) + '成功', txMaterial.value.name)
  txOpen.value = false
  await load()
}

/* 面板「新增记录」：先选物料再打开对应流水弹窗 */
const pickOpen = ref(false)
const pickType = ref<StockTxType>('in')
const pickMat = ref('')
function openPick(type: StockTxType) {
  pickType.value = type
  pickMat.value = ''
  pickOpen.value = true
}
function confirmPick() {
  if (!pickMat.value) {
    toast.warn('请选择物料')
    return
  }
  const m = materials.value.find((x) => x.id === pickMat.value)
  if (m) openTx(m, pickType.value)
  pickOpen.value = false
}

/* ----------------------------- 新增 / 编辑物料 ----------------------------- */
const matOpen = ref(false)
const matForm = ref<Partial<Material>>({})
function patchMat<K extends keyof Material>(k: K, v: unknown) {
  matForm.value = { ...matForm.value, [k]: v }
}
function openNewMat() {
  matForm.value = { projectId: pid.value || '', unit: '', category: '', stock: 0, safeStock: 0, unitPrice: 0 }
  matOpen.value = true
}
function openEditMat(m: Material) {
  matForm.value = { ...m }
  matOpen.value = true
}
async function saveMat() {
  const f = matForm.value
  if (!f.name) {
    toast.warn('请填写物料名称')
    return
  }
  const data = {
    code: f.code ?? '',
    name: f.name,
    category: f.category ?? '',
    spec: f.spec,
    unit: f.unit ?? '',
    brand: f.brand,
    supplierId: f.supplierId,
    stock: Number(f.stock ?? 0),
    safeStock: Number(f.safeStock ?? 0),
    unitPrice: Number(f.unitPrice ?? 0),
    projectId: f.projectId || undefined,
    location: f.location,
    remark: f.remark,
  }
  if (f.id) {
    await materialService.update(f.id, data)
    toast.ok('已保存', f.name)
  } else {
    await materialService.create(data)
    toast.ok('已新增物料', f.name)
  }
  matOpen.value = false
  await load()
}
async function removeMat(m: Material) {
  if (!confirm(`确认删除物料「${m.name}」？此操作不可撤销`)) return
  await materialService.remove(m.id)
  toast.ok('已删除', m.name)
  await load()
}

/* ----------------------------- SKU 完整生命周期 ----------------------------- */
const lifeOpen = ref(false)
const lifeMat = ref<Material | null>(null)
const lifeEvents = ref<StockTransaction[]>([])
async function openLifecycle(m: Material) {
  const { material, events } = await materialService.lifecycle(m.id)
  lifeMat.value = material ?? m
  lifeEvents.value = events
  lifeOpen.value = true
}

/* ----------------------------- 删除流水（自动回滚库存） ----------------------------- */
async function removeTx(t: StockTransaction) {
  if (!confirm(`确认删除该${labelOf(STOCK_TX_TYPE, t.type)}记录？库存数量将自动回滚`)) return
  await materialService.removeTx(t.id)
  toast.ok('已删除', matName(t.materialId))
  await load()
}

/* ----------------------------- 导出 ----------------------------- */
function doExport() {
  if (!filtered.value.length) {
    toast.warn('当前筛选条件下没有物料数据可导出')
    return
  }
  const filename = report.exportToExcel(
    (m) => ({
      编号: m.code || '',
      名称: m.name || '',
      类别: m.category || '',
      规格: m.spec || '',
      单位: m.unit || '',
      品牌: m.brand || '',
      当前库存: m.stock,
      安全库存: m.safeStock,
      单价: m.unitPrice,
      库存价值: m.stock * m.unitPrice,
      供应商: supplierName(m.supplierId),
      所属项目: m.projectId ? projOptions().find((p) => p.value === m.projectId)?.label ?? '—' : '公共库存',
      存放位置: m.location || '',
      库存状态: m.stock <= m.safeStock ? '库存不足' : '正常',
      备注: m.remark || '',
    }),
    {
      summary: [
        {
          项目: `${filtered.value.length} / ${materials.value.length} 项物料`,
          库存总量: filtered.value.reduce((a, m) => a + (m.stock ?? 0), 0),
          库存价值: filtered.value.reduce((a, m) => a + (m.stock ?? 0) * (m.unitPrice ?? 0), 0),
          库存不足: filtered.value.filter((m) => m.stock <= m.safeStock).length,
        },
      ],
      remark: `当前项目 ${pid.value ? projOptions().find((p) => p.value === pid.value)?.label ?? '—' : '全部'} · 导出人 ${app.settings.operatorName || '系统'}`,
    },
  )
  toast.ok('已导出', filename)
}
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 pb-6 sm:px-1">
    <PageHeader
      title="库存管理"
      :subtitle="`${materials.length} 项物料 · ${ov.low} 项库存预警 · 当前筛选 ${filtered.length} 项`"
    />

    <!-- 概览 -->
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="物料种类" :value="ov.sku" unit="SKU" tone="violet" hint="不同物料总数" />
      <GlassStat label="库存总量" :value="ov.quantity" tone="accent" hint="全部库存数量合计" />
      <GlassStat label="库存价值" :value="money(ov.value)" tone="teal" hint="按单价估算总额" />
      <GlassStat label="库存预警" :value="ov.low" unit="项" tone="risk" hint="低于安全库存" />
    </div>

    <!-- 模块切换 -->
    <GlassCard padding="sm" class="mb-3 mt-3">
      <GlassSegmented v-model="module" :options="MODULE_OPTS" size="sm" class="w-full" />
    </GlassCard>

    <!-- ============ 库存看板 ============ -->
    <template v-if="module === 'board'">
      <!-- 多维筛选工具条 -->
      <GlassCard padding="sm" class="mb-3">
        <div class="flex flex-wrap items-center gap-2.5">
          <div class="min-w-[200px] flex-1">
            <GlassInput
              v-model="report.filterState.keyword"
              size="sm"
              type="search"
              placeholder="搜索名称 / 类别 / 规格 / 编号 / 品牌"
            >
              <template #icon><Search class="h-4 w-4" /></template>
            </GlassInput>
          </div>
          <GlassSegmented v-model="report.filterState.stockLevel" :options="STOCK_LEVEL_OPTS" size="sm" />
          <GlassInput v-model="report.filterState.category" size="sm" placeholder="类别" class="max-w-[120px]" />
          <GlassInput v-model="report.filterState.brand" size="sm" placeholder="品牌" class="max-w-[120px]" />
          <GlassInput
            v-model="report.filterState.supplierId"
            size="sm"
            :options="[{ value: '', label: '全部供应商' }, ...supplierOptions]"
            class="max-w-[160px]"
          />
          <GlassInput v-model="pid" size="sm" :options="PROJ_OPTS" class="max-w-[160px]" />
          <GlassButton size="xs" variant="ghost" @click="report.reset">
            <RotateCcw class="h-3.5 w-3.5" />重置
          </GlassButton>
          <span class="ml-auto text-[11.5px] text-ink-3">共 {{ filtered.length }} / {{ materials.length }} 项</span>
        </div>
      </GlassCard>

      <!-- 物料列表 -->
      <CrudTable
        :columns="columns"
        :rows="filtered"
        :loading="loading"
        :row-key="(r) => r.id"
        :new-label="canEdit('material') ? '新增物料' : undefined"
        empty-text="暂无物料"
        @new="openNewMat"
        @row-click="(r: Material) => canEdit('material') && openEditMat(r)"
      >
        <template #actions>
          <GlassButton size="sm" variant="secondary" @click="doExport">
            <Download class="h-3.5 w-3.5" />导出 Excel
          </GlassButton>
        </template>
        <template #row="{ row }">
          <td class="px-4 py-3"><span class="font-medium text-ink-1">{{ row.name }}</span></td>
          <td class="px-4 py-3 text-ink-2">{{ row.category || '—' }}</td>
          <td class="px-4 py-3 text-ink-3">{{ row.spec || '—' }}</td>
          <td class="px-4 py-3 text-right">
            <span class="t-num" :class="row.stock <= row.safeStock ? 'font-semibold text-risk' : 'text-ink-1'">{{ row.stock }}</span>
            <GlassBadge v-if="row.stock <= row.safeStock" label="库存不足" tone="risk" size="xs" class="ml-1.5" />
          </td>
          <td class="t-num px-4 py-3 text-right text-ink-3">{{ row.safeStock }}</td>
          <td class="t-num px-4 py-3 text-right text-ink-2">{{ money(row.unitPrice) }}</td>
          <td class="t-num px-4 py-3 text-right font-medium text-ink-1">{{ money(row.stock * row.unitPrice) }}</td>
          <td class="px-4 py-3 text-ink-2">{{ supplierName(row.supplierId) }}</td>
          <td class="px-4 py-3">
            <div v-if="canEdit('material')" class="flex flex-wrap items-center gap-1.5">
              <GlassButton size="xs" variant="ghost" @click.stop="openTx(row, 'in')"><ArrowDownToLine class="h-3.5 w-3.5" />进货</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openTx(row, 'out')"><ArrowUpFromLine class="h-3.5 w-3.5" />出库</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openTx(row, 'issue')"><UserCheck class="h-3.5 w-3.5" />领用</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openTx(row, 'return')"><Undo2 class="h-3.5 w-3.5" />返库</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openLifecycle(row)"><History class="h-3.5 w-3.5" />生命周期</GlassButton>
              <button
                type="button"
                class="focus-ring grid h-7 w-7 place-items-center rounded-full text-ink-3 transition-colors hover:bg-risk/12 hover:text-risk"
                title="删除"
                @click.stop="removeMat(row)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
            <GlassButton v-else size="xs" variant="ghost" @click.stop="openLifecycle(row)"><History class="h-3.5 w-3.5" />生命周期</GlassButton>
          </td>
        </template>
        <template #card="{ row }">
          <div class="glass rounded-[18px] p-3.5" @click="canEdit('material') && openEditMat(row)">
            <div class="flex items-center justify-between gap-2">
              <span class="truncate text-[14px] font-medium text-ink-1">{{ row.name }}</span>
              <GlassBadge v-if="row.stock <= row.safeStock" label="库存不足" tone="risk" size="xs" />
            </div>
            <div class="mt-1.5 flex items-center justify-between text-[12px] text-ink-3">
              <span>{{ row.category }} · {{ row.spec || '—' }}</span>
              <span class="t-num text-ink-1">{{ row.stock }}{{ row.unit }} · {{ money(row.stock * row.unitPrice) }}</span>
            </div>
            <div v-if="canEdit('material')" class="mt-2.5 flex flex-wrap items-center gap-1.5">
              <GlassButton size="xs" variant="ghost" @click.stop="openTx(row, 'in')">进货</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openTx(row, 'out')">出库</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openTx(row, 'issue')">领用</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openTx(row, 'return')">返库</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openLifecycle(row)">生命周期</GlassButton>
            </div>
          </div>
        </template>
      </CrudTable>
    </template>
    <!-- ============ 统计报表 ============ -->
    <template v-else-if="module === 'report'">
      <!-- 多维筛选工具条 -->
      <GlassCard padding="sm" class="mb-3">
        <div class="flex flex-wrap items-center gap-2.5">
          <div class="min-w-[180px] flex-1">
            <GlassInput v-model="repKeyword" size="sm" type="search" placeholder="搜索物料 / 类型 / 供应商 / 经办">
              <template #icon><Search class="h-4 w-4" /></template>
            </GlassInput>
          </div>
          <GlassInput v-model="repType" size="sm" :options="typeOptions" class="max-w-[130px]" />
          <GlassInput v-model="repSupplier" size="sm" :options="[{ value: '', label: '全部供应商' }, ...supplierOptions]" class="max-w-[160px]" />
          <GlassInput v-model="repProject" size="sm" :options="PROJ_OPTS" class="max-w-[160px]" />
          <GlassButton size="xs" variant="ghost" @click="resetReport"><RotateCcw class="h-3.5 w-3.5" />重置</GlassButton>
          <GlassButton size="sm" variant="secondary" @click="doReportExport"><Download class="h-3.5 w-3.5" />导出 Excel</GlassButton>
        </div>
        <div class="mt-2.5 flex flex-wrap items-center gap-2.5">
          <span class="text-[11.5px] text-ink-3">业务日期</span>
          <GlassInput v-model="repFrom" type="date" size="sm" class="max-w-[150px]" />
          <span class="text-[11.5px] text-ink-4">至</span>
          <GlassInput v-model="repTo" type="date" size="sm" class="max-w-[150px]" />
          <span class="ml-auto text-[11.5px] text-ink-3">共 {{ reportTxs.length }} 条流水</span>
        </div>
      </GlassCard>

      <!-- 统计卡片 -->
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
            <p class="text-[11px] text-ink-4">金额</p>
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
      <CrudTable
        :columns="reportColumns"
        :rows="reportTxs"
        :loading="loading"
        :row-key="(r) => r.id"
        empty-text="暂无流水"
      >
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
          <td class="px-4 py-3 text-ink-3">{{ row.purchaseOrderId ? orderCode(row.purchaseOrderId) : '—' }}</td>
        </template>
      </CrudTable>
    </template>

    <!-- ============ 流水面板：进货 / 出库 / 领用 / 返库 ============ -->
    <template v-else>
      <GlassCard padding="sm" class="mb-3">
        <div class="flex items-center gap-2.5">
          <span class="text-[13px] font-medium text-ink-1">{{ labelOf(STOCK_TX_TYPE, module) }}共 {{ panelTxs.length }} 条</span>
          <span class="ml-auto text-[11.5px] text-ink-3">合计数量 {{ panelTxs.reduce((a, t) => a + t.quantity, 0) }}</span>
          <GlassButton v-if="canEdit('material')" size="sm" variant="primary" @click="openPick(module)">
            <ArrowDownToLine class="h-3.5 w-3.5" />新增记录
          </GlassButton>
        </div>
      </GlassCard>
      <CrudTable
        :columns="panelColumns"
        :rows="panelTxs"
        :loading="loading"
        :row-key="(r) => r.id"
        empty-text="暂无记录"
      >
        <template #row="{ row }">
          <td class="px-4 py-3"><span class="font-medium text-ink-1">{{ matName(row.materialId) }}</span></td>
          <td class="px-4 py-3 text-ink-2">{{ row.date }}</td>
          <td class="px-4 py-3 text-right">
            <span class="font-semibold" :class="row.type === 'in' || row.type === 'return' ? 'text-ok' : 'text-risk'">
              {{ row.type === 'in' || row.type === 'return' ? '+' : '-' }}{{ row.quantity }}
            </span>
          </td>
          <td class="px-4 py-3 text-ink-2">
            <template v-if="row.type === 'out'">{{ row.toWhere || projName(row.projectId) || '—' }}</template>
            <template v-else-if="row.type === 'issue'">{{ row.employeeName || '—' }}</template>
            <template v-else-if="row.type === 'in'">供应商：{{ supplierName(row.supplierId) }}</template>
            <template v-else>返库登记</template>
          </td>
          <td class="px-4 py-3 text-ink-2">{{ row.operator || '—' }}</td>
          <td class="px-4 py-3 text-ink-3">{{ row.remark || '—' }}</td>
          <td class="px-4 py-3">
            <GlassButton v-if="canEdit('material')" size="xs" variant="ghost" @click.stop="removeTx(row)">
              <Trash2 class="h-3.5 w-3.5" />删除
            </GlassButton>
          </td>
        </template>
      </CrudTable>
    </template>

    <!-- 进货 / 出库 / 领用 / 返库 -->
    <GlassSheet
      :open="txOpen"
      :title="txMaterial ? `${labelOf(STOCK_TX_TYPE, txForm.type as StockTxType)} · ${txMaterial.name}` : '库存变动'"
      subtitle="记录库存变动并实时同步库存数量"
      @close="txOpen = false"
    >
      <div v-if="txMaterial" class="grid gap-3.5 sm:grid-cols-2">
        <GlassField label="数量" required>
          <GlassInput type="number" :model-value="txForm.quantity" suffix="个" @update:model-value="(v) => (txForm.quantity = v as number)" />
        </GlassField>
        <GlassField label="单价（元）">
          <GlassInput type="number" :model-value="txForm.unitPrice" @update:model-value="(v) => (txForm.unitPrice = v as number)" />
        </GlassField>

        <!-- 出库：去向 -->
        <GlassField v-if="txForm.type === 'out'" label="出库去向" required hint="项目名 / 客户名 / 具体位置">
          <GlassInput :model-value="txForm.toWhere" placeholder="如：XX 小区 3 号楼" @update:model-value="(v) => (txForm.toWhere = v as string)" />
        </GlassField>
        <!-- 领用：领用人 -->
        <GlassField v-else-if="txForm.type === 'issue'" label="领用人" required>
          <GlassInput :model-value="txForm.employeeId" :options="empOptions()" @update:model-value="(v) => (txForm.employeeId = v as string)" />
        </GlassField>
        <template v-else-if="txForm.type === 'in'">
          <!-- 关联采购单（仅作来源追溯） -->
          <GlassField label="关联采购单" hint="选中后自动带入供应商，仅作来源追溯">
            <GlassInput :model-value="txForm.purchaseOrderId" :options="[{ value: '', label: '不关联采购单' }, ...purchaseOptions]" @update:model-value="onPickPurchase" />
          </GlassField>
          <!-- 供应商 -->
          <GlassField label="供应商">
            <GlassInput :model-value="txForm.supplierId" :options="[{ value: '', label: '未指定' }, ...supplierOptions]" @update:model-value="(v) => (txForm.supplierId = v as string)" />
          </GlassField>
        </template>

        <GlassField label="关联项目">
          <GlassInput :model-value="txForm.projectId" :options="[{ value: '', label: '不关联项目' }, ...projOptions()]" @update:model-value="(v) => (txForm.projectId = v as string)" />
        </GlassField>
        <GlassField label="经办人" required>
          <GlassInput :model-value="txForm.operator" placeholder="操作人姓名" @update:model-value="(v) => (txForm.operator = v as string)" />
        </GlassField>
        <GlassField label="日期">
          <GlassInput type="date" :model-value="txForm.date" @update:model-value="(v) => (txForm.date = v as string)" />
        </GlassField>
        <GlassField label="备注" :span="2">
          <GlassInput type="textarea" :rows="2" :model-value="txForm.remark" @update:model-value="(v) => (txForm.remark = v as string)" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="txOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="saveTx">保存</GlassButton>
      </template>
    </GlassSheet>

    <!-- 流水新增：选择物料 -->
    <GlassSheet :open="pickOpen" :title="`选择物料 · ${labelOf(STOCK_TX_TYPE, pickType)}`" subtitle="库存流水必须关联一个 SKU" @close="pickOpen = false">
      <GlassField label="物料" required>
        <GlassInput :model-value="pickMat" :options="matOptions" placeholder="搜索并选择物料" @update:model-value="(v) => (pickMat = v as string)" />
      </GlassField>
      <template #footer>
        <GlassButton variant="ghost" @click="pickOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="confirmPick">下一步</GlassButton>
      </template>
    </GlassSheet>

    <!-- 新增 / 编辑物料 -->
    <GlassSheet
      :open="matOpen"
      :title="matForm.id ? '编辑物料' : '新增物料'"
      subtitle="登记物料基础信息与库存参数（SKU = 名称 + 品牌 + 规格 + 单位）"
      @close="matOpen = false"
    >
      <div class="grid gap-3.5 sm:grid-cols-2">
        <GlassField label="物料名称" required>
          <GlassInput :model-value="matForm.name" placeholder="例如：超六类网线" @update:model-value="(v) => patchMat('name', v)" />
        </GlassField>
        <GlassField label="物料编号">
          <GlassInput :model-value="matForm.code" placeholder="MAT-001" @update:model-value="(v) => patchMat('code', v)" />
        </GlassField>
        <GlassField label="类别">
          <GlassInput :model-value="matForm.category" placeholder="线缆 / 管材 / 设备" @update:model-value="(v) => patchMat('category', v)" />
        </GlassField>
        <GlassField label="规格">
          <GlassInput :model-value="matForm.spec" placeholder="如 CAT6A" @update:model-value="(v) => patchMat('spec', v)" />
        </GlassField>
        <GlassField label="单位">
          <GlassInput :model-value="matForm.unit" placeholder="米 / 箱 / 台" @update:model-value="(v) => patchMat('unit', v)" />
        </GlassField>
        <GlassField label="品牌">
          <GlassInput :model-value="matForm.brand" @update:model-value="(v) => patchMat('brand', v)" />
        </GlassField>
        <GlassField label="供应商">
          <GlassInput :model-value="matForm.supplierId" :options="[{ value: '', label: '未指定' }, ...supplierOptions]" @update:model-value="(v) => patchMat('supplierId', v)" />
        </GlassField>
        <GlassField label="所属项目">
          <GlassInput :model-value="matForm.projectId" :options="[{ value: '', label: '公共库存' }, ...projOptions()]" @update:model-value="(v) => patchMat('projectId', v)" />
        </GlassField>
        <GlassField label="当前库存">
          <GlassInput type="number" :model-value="matForm.stock" @update:model-value="(v) => patchMat('stock', v)" />
        </GlassField>
        <GlassField label="安全库存">
          <GlassInput type="number" :model-value="matForm.safeStock" @update:model-value="(v) => patchMat('safeStock', v)" />
        </GlassField>
        <GlassField label="单价（元）">
          <GlassInput type="number" :model-value="matForm.unitPrice" @update:model-value="(v) => patchMat('unitPrice', v)" />
        </GlassField>
        <GlassField label="存放位置">
          <GlassInput :model-value="matForm.location" placeholder="如：1 号库房 A 排" @update:model-value="(v) => patchMat('location', v)" />
        </GlassField>
        <GlassField label="备注" :span="2">
          <GlassInput type="textarea" :rows="2" :model-value="matForm.remark" @update:model-value="(v) => patchMat('remark', v)" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="matOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="saveMat">保存</GlassButton>
      </template>
    </GlassSheet>

    <!-- SKU 完整生命周期 -->
    <GlassSheet
      :open="lifeOpen"
      :title="lifeMat ? `生命周期 · ${lifeMat.name}` : '生命周期'"
      :subtitle="lifeMat ? `${[lifeMat.brand, lifeMat.spec].filter(Boolean).join(' ') || '—'} · 单位 ${lifeMat.unit} · 当前库存 ${lifeMat.stock}` : ''"
      @close="lifeOpen = false"
    >
      <div v-if="lifeMat" class="space-y-1">
        <div class="mb-3 grid grid-cols-3 gap-2 text-center">
          <div class="glass rounded-[14px] py-2.5">
            <p class="text-[11px] text-ink-4">当前库存</p>
            <p class="t-num text-[16px] font-semibold text-ink-1">{{ lifeMat.stock }}{{ lifeMat.unit }}</p>
          </div>
          <div class="glass rounded-[14px] py-2.5">
            <p class="text-[11px] text-ink-4">安全库存</p>
            <p class="t-num text-[16px] font-semibold text-ink-1">{{ lifeMat.safeStock }}{{ lifeMat.unit }}</p>
          </div>
          <div class="glass rounded-[14px] py-2.5">
            <p class="text-[11px] text-ink-4">库存价值</p>
            <p class="t-num text-[16px] font-semibold text-ink-1">{{ money(lifeMat.stock * lifeMat.unitPrice) }}</p>
          </div>
        </div>

        <p v-if="!lifeEvents.length" class="py-6 text-center text-[13px] text-ink-4">该 SKU 暂无库存流水，请通过「进货」录入首批入库。</p>

        <ol v-else class="relative ml-2 border-l border-nv-4 pl-4">
          <li v-for="e in lifeEvents" :key="e.id" class="relative pb-4 last:pb-0">
            <span
              class="absolute -left-[21px] top-1 h-3 w-3 rounded-full ring-2 ring-nv-1"
              :style="{ background: STOCK_TX_TYPE.find((s) => s.value === e.type)?.color ?? '#30D158' }"
            />
            <div class="flex flex-wrap items-center gap-2">
              <GlassBadge :label="labelOf(STOCK_TX_TYPE, e.type)" :tone="txTone(e.type)" size="xs" />
              <span class="t-num text-[14px] font-semibold" :class="e.type === 'in' || e.type === 'return' ? 'text-ok' : 'text-risk'">
                {{ e.type === 'in' || e.type === 'return' ? '+' : '-' }}{{ e.quantity }}{{ lifeMat.unit }}
              </span>
              <span class="text-[12px] text-ink-3">{{ e.date }}</span>
            </div>
            <div class="mt-0.5 text-[12.5px] text-ink-2">
              <template v-if="e.type === 'out'">出库去向：{{ e.toWhere || projName(e.projectId) || '—' }}</template>
              <template v-else-if="e.type === 'issue'">领用人：{{ e.employeeName || '—' }}</template>
              <template v-else-if="e.type === 'in'">供应商：{{ supplierName(e.supplierId) }}</template>
              <template v-else>返库登记（多余设备重新入库）</template>
              <span class="text-ink-4"> · 经办 {{ e.operator || '—' }}</span>
            </div>
            <div v-if="e.remark" class="mt-0.5 text-[11.5px] text-ink-4">{{ e.remark }}</div>
          </li>
        </ol>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="lifeOpen = false">关闭</GlassButton>
        <GlassButton v-if="canEdit('material') && lifeMat" variant="primary" @click="lifeOpen = false; openTx(lifeMat, 'in')">
          <ArrowDownToLine class="h-3.5 w-3.5" />入库
        </GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>
