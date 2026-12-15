<script setup lang="ts">
/** 库存管理（ERP 式进销存）：库存看板 + 进货 / 出库 / 领用 / 返库流水 + SKU 完整生命周期 */
import { computed, onMounted, ref, watch } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSelectMenu from '@/components/glass/GlassSelectMenu.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import MobileFilterGroup from '@/components/glass/MobileFilterGroup.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import GlassField from '@/components/glass/GlassField.vue'
import StockReportPanel from '@/components/stock/StockReportPanel.vue'
import StockDocListPanel from '@/components/stock/StockDocListPanel.vue'
import StockDocSheet from '@/components/stock/StockDocSheet.vue'
import StockDocDetail from '@/components/stock/StockDocDetail.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useReportFilter } from '@/composables/useReportFilter'
import { usePermission } from '@/composables/usePermission'
import { useNewIntent } from '@/composables/useNewIntent'
import { materialService } from '@/services/materialService'
import { purchaseService } from '@/services/purchaseService'
import { stockDocService } from '@/services/stockDocService'
import { contactService } from '@/services/contactService'
import { employeeService } from '@/services/employeeService'
import { STOCK_TX_TYPE, labelOf } from '@/constants'
import { money, n2 } from '@/utils'
import { MATERIAL_CATEGORIES, isMaterialEnabled } from '@/models'
import type { Contact, Employee, Material, PurchaseOrder, StockDoc, StockDocKind, StockTransaction, StockTxType } from '@/models'
import {
  ArrowDownToLine,
  ClipboardCheck,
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
const { projOptions } = useLookups()
const toast = useToast()
const { canEdit } = usePermission()

/** 当前项目（与全局 store 双向绑定，用于项目筛选） */
const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})
function setPid(v: string) {
  pid.value = v || ''
}

const materials = ref<Material[]>([])
const contacts = ref<Contact[]>([])
const employees = ref<Employee[]>([])
const txs = ref<StockTransaction[]>([])
const orders = ref<PurchaseOrder[]>([])
const docs = ref<StockDoc[]>([])
/* 出入库单据：服务端分页（单据是长期累积的明细，最容易涨到几千条） */
const docPage = ref(1)
const docPageSize = ref(50)
const docTotal = ref(0)
const docKeyword = ref('')
const docKindFilter = ref<'all' | StockDocKind>('all')
const docPaging = computed(() => ({ page: docPage.value, pageSize: docPageSize.value, total: docTotal.value }))

async function loadDocs() {
  const filter: Record<string, unknown> = {}
  if (docKindFilter.value !== 'all') filter.kind = docKindFilter.value
  const res = await stockDocService.page({
    page: docPage.value,
    pageSize: docPageSize.value,
    filter,
    q: docKeyword.value.trim() || undefined,
    sort: '-date',
  })
  docs.value = res.items
  docTotal.value = res.total
}
/* 筛选变化一律回到第 1 页，避免停在不存在的页码上 */
watch([docKeyword, docKindFilter], () => {
  if (docPage.value === 1) void loadDocs()
  else docPage.value = 1
})
watch([docPage, docPageSize], () => void loadDocs())
const ov = ref<{ sku: number; quantity: number; value: number; low: number }>({ sku: 0, quantity: 0, value: 0, low: 0 })
const loading = ref(false)
const loadError = ref('')

const contactMap = computed(() => new Map(contacts.value.map((c) => [c.id, c])))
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
const module = ref<'board' | StockTxType | 'report' | 'docs'>('board')
const MODULE_OPTS = [
  { value: 'board', label: '库存看板' },
  { value: 'in', label: '进货记录' },
  { value: 'out', label: '出库记录' },
  { value: 'issue', label: '领用记录' },
  { value: 'return', label: '返库记录' },
  { value: 'docs', label: '出入库单据' },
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

/** 折叠面板里生效的条件数量：手机上给「更多筛选」显示小圆点 */
const advCount = computed(
  () =>
    [report.filterState.category, report.filterState.brand, report.filterState.supplierId].filter(
      (v) => v !== undefined && v !== null && String(v) !== '',
    ).length,
)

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
const panelTxs = computed(() =>
  module.value === 'board' || module.value === 'report' || module.value === 'docs'
    ? []
    : txs.value.filter((t) => t.type === module.value),
)
const panelColumns = [
  { key: 'material', label: '物料' },
  { key: 'date', label: '时间' },
  { key: 'quantity', label: '数量', align: 'right' as const },
  { key: 'counterpart', label: '去向 / 领用人' },
  { key: 'operator', label: '经办人' },
  { key: 'remark', label: '备注' },
  { key: 'source', label: '来源单据' },
  { key: 'op', label: '操作' },
]

/* ----------------------------- 数据加载 ----------------------------- */
async function load() {
  loading.value = true
  loadError.value = ''
  let mats, cts, emps, o, allTx, pos
  try {
    ;[mats, cts, emps, o, allTx, pos] = await Promise.all([
    materialService.list(),
    contactService.list(),
    employeeService.list(),
    materialService.overview(),
    materialService.transactions(),
    purchaseService.list(),
    ])
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '请稍后重试'
    loading.value = false
    return
  }
  materials.value = mats
  contacts.value = cts
  employees.value = emps
  ov.value = { sku: o.sku, quantity: o.quantity, value: o.value, low: o.low }
  txs.value = allTx
  orders.value = pos
  await loadDocs()
  loading.value = false
}
onMounted(load)

useNewIntent({
  in: () => toast.info('请选择物料', '在「库存看板」点击对应行的「进货」按钮录入'),
  out: () => toast.info('请选择物料', '在「库存看板」点击对应行的「出库」按钮录入'),
  issue: () => toast.info('请选择物料', '在「库存看板」点击对应行的「领用」按钮录入'),
  return: () => toast.info('请选择物料', '在「库存看板」点击对应行的「返库」按钮录入'),
})

/* ----------------------------- 库存单据（入库单 / 出库单） ----------------------------- */
const docOpen = ref(false)
const docKind = ref<StockDocKind>('in')
const docType = ref<StockTxType>('in')
const docMaterial = ref('')
const docAttach = ref<StockTransaction[]>([])

function openDoc(kind: StockDocKind, opts: { type?: StockTxType; materialId?: string; attach?: StockTransaction[] } = {}) {
  docKind.value = kind
  docType.value = opts.type ?? (kind === 'in' ? 'in' : 'out')
  docMaterial.value = opts.materialId ?? ''
  docAttach.value = opts.attach ?? []
  docOpen.value = true
}

const docDetailOpen = ref(false)
const docDetail = ref<StockDoc | null>(null)
/** 作废单据：保留原单据，生成反向流水冲平库存 */
async function onVoidDoc(doc: StockDoc) {
  try {
    const updated = await stockDocService.voidDoc(doc.id, { operator: app.settings.operatorName || '系统' })
    await load()
    toast.ok('已作废', `${doc.code} 已生成冲账流水，库存已回滚`)
    if (docDetailOpen.value && docDetail.value?.id === doc.id) docDetail.value = updated
  } catch (e) {
    toast.error('作废失败', e instanceof Error ? e.message : '请稍后重试')
  }
}

/** 详情页里作废：确认后作废并关闭抽屉（列表会刷新） */
async function onVoidFromDetail() {
  const doc = docDetail.value
  if (!doc) return
  docDetailOpen.value = false
  await onVoidDoc(doc)
}

function showDoc(doc: StockDoc) {
  docDetail.value = doc
  docDetailOpen.value = true
}

/** 点击流水的来源单据：有单据看单据，没单据走补挂 */
async function openDocByTx(t: StockTransaction) {
  if (!t.docId) return attachTx(t)
  const doc = await stockDocService.get(t.docId)
  if (doc) showDoc(doc)
  else toast.warn('单据不存在', '可能已被删除')
}

function attachTx(t: StockTransaction) {
  openDoc(t.type === 'in' || t.type === 'return' ? 'in' : 'out', { type: t.type, attach: [t] })
}

async function onDocSaved() {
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
  if (m) openDoc(pickType.value === 'in' || pickType.value === 'return' ? 'in' : 'out', { type: pickType.value, materialId: m.id })
  pickOpen.value = false
}

/* ----------------------------- 库存盘点 ----------------------------- */
const countOpen = ref(false)
const countForm = ref({ materialId: '', realStock: 0, remark: '' })
const countMat = computed(() => materials.value.find((m) => m.id === countForm.value.materialId) ?? null)
const countDiff = computed(() => (countMat.value ? n2(Number(countForm.value.realStock) - countMat.value.stock) : 0))

function openCount(m?: Material) {
  const target = m ?? filtered.value[0] ?? materials.value[0]
  countForm.value = { materialId: target?.id ?? '', realStock: target?.stock ?? 0, remark: '' }
  countOpen.value = true
}

function onPickCountMat(v: unknown) {
  const m = materials.value.find((x) => x.id === String(v ?? ''))
  countForm.value.materialId = m?.id ?? ''
  countForm.value.realStock = m?.stock ?? 0
}

async function submitCount() {
  const m = countMat.value
  if (!m) return toast.warn('请选择物料')
  const { diff } = await materialService.stocktake(m.id, Number(countForm.value.realStock) || 0, countForm.value.remark)
  if (diff === 0) toast.info('账实一致', `${m.name} 无需调整`)
  else toast.ok(diff > 0 ? '盘盈已入账' : '盘亏已冲销', `${m.name} ${diff > 0 ? '+' : ''}${diff}${m.unit}`)
  countOpen.value = false
  await load()
}

/* ----------------------------- 新增 / 编辑物料 ----------------------------- */
const matOpen = ref(false)
const matForm = ref<Partial<Material>>({})
function patchMat<K extends keyof Material>(k: K, v: unknown) {
  matForm.value = { ...matForm.value, [k]: v }
}
function openNewMat() {
  matForm.value = {
    projectId: pid.value || '',
    unit: '',
    category: MATERIAL_CATEGORIES[0],
    stock: 0,
    safeStock: 0,
    unitPrice: 0,
    enabled: true,
  }
  matOpen.value = true
}

/** 重复档案检测：同名或同编码只提一句，不阻断（历史数据可能有正当重名） */
const dupHint = computed(() => {
  const f = matForm.value
  if (!f.name && !f.code) return ''
  const same = materials.value.filter(
    (m) => m.id !== f.id && ((f.code && m.code === f.code) || (f.name && m.name.trim() === f.name.trim())),
  )
  if (!same.length) return ''
  return `已存在同名/同编码档案：${same.map((m) => `${m.name}（${m.code || '无编码'}）`).join('、')}`
})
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
    barcode: f.barcode,
    auxUnit: f.auxUnit,
    refPrice: f.refPrice == null ? undefined : Number(f.refPrice),
    imageId: f.imageId,
    enabled: f.enabled !== false,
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
async function doExport() {
  if (!filtered.value.length) {
    toast.warn('当前筛选条件下没有物料数据可导出')
    return
  }
  const filename = await report.exportToExcel(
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
  <div class="page-surface anim-in">
    <PageHeader
      title="库存管理"
      :subtitle="`${materials.length} 项物料 · ${ov.low} 项库存预警 · 当前筛选 ${filtered.length} 项`"
    >
      <template #actions>
        <GlassButton v-if="canEdit('material')" variant="primary" size="sm" @click="openNewMat">新增物料</GlassButton>
        <GlassButton v-if="canEdit('material')" size="sm" variant="secondary" @click="openDoc('in')">
          <ArrowDownToLine class="h-3.5 w-3.5" />入库单
        </GlassButton>
        <GlassButton v-if="canEdit('material')" size="sm" variant="secondary" @click="openDoc('out', { type: 'issue' })">
          <ArrowUpFromLine class="h-3.5 w-3.5" />出库单
        </GlassButton>
        <GlassButton v-if="canEdit('material')" size="sm" variant="secondary" @click="openCount">
          <ClipboardCheck class="h-3.5 w-3.5" />库存盘点
        </GlassButton>
      </template>
    </PageHeader>

    <!-- 概览 -->
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="物料种类" :value="ov.sku" unit="SKU" tone="violet" hint="不同物料总数" />
      <GlassStat label="库存总量" :value="ov.quantity" tone="accent" hint="全部库存数量合计" />
      <GlassStat label="库存价值" :value="money(ov.value)" tone="teal" hint="按单价估算总额" />
      <GlassStat label="库存预警" :value="ov.low" unit="项" tone="risk" hint="低于安全库存" />
    </div>

    <!-- 模块切换 -->
    <GlassCard padding="sm" class="mb-3 mt-3">
      <div class="sm:hidden"><GlassSegmented v-model="module" :options="MODULE_OPTS" size="sm" /></div>
      <div class="hidden sm:block">
        <GlassSegmented v-model="module" :options="MODULE_OPTS" size="sm" />
      </div>
    </GlassCard>

    <!-- ============ 库存看板 ============ -->
    <template v-if="module === 'board'">
      <!-- 多维筛选工具条 -->
      <GlassCard padding="sm" class="mb-3">
        <div class="flex flex-wrap items-center gap-2.5">
          <div class="w-full sm:min-w-[200px] sm:flex-1">
            <GlassInput
              v-model="report.filterState.keyword"
              size="sm"
              type="search"
              placeholder="搜索名称 / 类别 / 规格 / 编号 / 品牌"
            >
              <template #icon><Search class="h-4 w-4" /></template>
            </GlassInput>
          </div>
          <GlassSegmented v-model="report.filterState.stockLevel" :options="STOCK_LEVEL_OPTS" size="sm" class="max-sm:w-full" />
          <MobileFilterGroup label="更多筛选" :count="advCount" @reset="report.reset">
            <GlassInput v-model="report.filterState.category" size="sm" placeholder="类别" class="sm:max-w-[120px]" />
            <GlassInput v-model="report.filterState.brand" size="sm" placeholder="品牌" class="sm:max-w-[120px]" />
            <GlassSelectMenu
              :model-value="report.filterState.supplierId ?? ''"
              label="供应商"
              :options="supplierOptions"
              :width="320"
              searchable
              class="sm:max-w-[220px]"
              @update:model-value="(v) => (report.filterState.supplierId = v as string)"
            />
            <GlassSelectMenu
              :model-value="pid"
              label="项目"
              :options="PROJ_OPTS.filter((o) => o.value)"
              :width="340"
              searchable
              class="sm:max-w-[240px]"
              @update:model-value="(v) => setPid(v as string)"
            />
            <GlassButton size="sm" variant="ghost" class="justify-center max-sm:hidden" @click="report.reset">
              <RotateCcw class="h-3.5 w-3.5" />重置
            </GlassButton>
          </MobileFilterGroup>
          <span class="ml-auto hidden text-[12px] text-ink-3 sm:block">共 {{ filtered.length }} / {{ materials.length }} 项</span>
        </div>
        <p class="mt-2 text-[12px] text-ink-3 sm:hidden">共 {{ filtered.length }} / {{ materials.length }} 项物料</p>
      </GlassCard>

      <!-- 物料列表 -->
      <CrudTable
        :error="loadError"
        @retry="load"
        :columns="columns"
        :rows="filtered"
        :loading="loading"
        :row-key="(r) => r.id"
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
              <GlassButton size="xs" variant="ghost" @click.stop="openDoc('in', { materialId: row.id })"><ArrowDownToLine class="h-3.5 w-3.5" />入库</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openDoc('out', { type: 'out', materialId: row.id })"><ArrowUpFromLine class="h-3.5 w-3.5" />出库</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openDoc('out', { type: 'issue', materialId: row.id })"><UserCheck class="h-3.5 w-3.5" />领用</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openDoc('out', { type: 'return', materialId: row.id })"><Undo2 class="h-3.5 w-3.5" />返库</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openCount(row as Material)"><ClipboardCheck class="h-3.5 w-3.5" />盘点</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openLifecycle(row)"><History class="h-3.5 w-3.5" />生命周期</GlassButton>
              <button
                type="button"
                class="focus-ring grid h-9 w-9 place-items-center rounded-full text-ink-3 transition-colors hover:bg-risk/12 hover:text-risk"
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
              <GlassButton size="xs" variant="ghost" @click.stop="openDoc('in', { materialId: row.id })">入库</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openDoc('out', { type: 'out', materialId: row.id })">出库</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openDoc('out', { type: 'issue', materialId: row.id })">领用</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openDoc('out', { type: 'return', materialId: row.id })">返库</GlassButton>
              <GlassButton size="xs" variant="ghost" @click.stop="openLifecycle(row)">生命周期</GlassButton>
            </div>
          </div>
        </template>
      </CrudTable>
    </template>
    <!-- ============ 统计报表（独立面板） ============ -->
    <StockReportPanel
      v-else-if="module === 'report'"
      :txs="txs"
      :materials="materials"
      :contacts="contacts"
      :orders="orders"
      :loading="loading"
      :project-id="pid"
      :operator-name="app.settings.operatorName"
      @open-doc="openDocByTx"
      @attach="attachTx"
    />

    <!-- ============ 流水面板：进货 / 出库 / 领用 / 返库 ============ -->
    <!-- ============ 出入库单据 ============ -->
    <StockDocListPanel
      v-else-if="module === 'docs'"
      :docs="docs"
      :loading="loading"
      :can-edit="canEdit('material')"
      :project-name-of="projName"
      :paging="docPaging"
      v-model:keyword="docKeyword"
      v-model:kind="docKindFilter"
      @update:page="(p: number) => (docPage = p)"
      @update:page-size="(n: number) => { docPageSize = n; docPage = 1 }"
      @view="showDoc"
      @create-in="openDoc('in')"
      @create-out="openDoc('out', { type: 'issue' })"
      @void="onVoidDoc"
    />

    <template v-else>
      <GlassCard padding="sm" class="mb-3">
        <div class="flex items-center gap-2.5">
          <span class="text-[13px] font-medium text-ink-1">{{ labelOf(STOCK_TX_TYPE, module as StockTxType) }}共 {{ panelTxs.length }} 条</span>
          <span class="ml-auto text-[12px] text-ink-3">合计数量 {{ panelTxs.reduce((a, t) => a + t.quantity, 0) }}</span>
          <GlassButton v-if="canEdit('material')" size="sm" variant="primary" @click="openPick(module)">
            <ArrowDownToLine class="h-3.5 w-3.5" />新增记录
          </GlassButton>
        </div>
      </GlassCard>
      <CrudTable
        :error="loadError"
        @retry="load"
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
            <button v-if="row.docCode" type="button" class="text-[12px] font-medium text-accent hover:opacity-70" @click.stop="openDocByTx(row)">{{ row.docCode }}</button>
            <button v-else type="button" class="text-[12px] text-accent hover:opacity-70" @click.stop="attachTx(row)">补挂单据</button>
          </td>
          <td class="px-4 py-3">
            <GlassButton v-if="canEdit('material')" size="xs" variant="ghost" @click.stop="removeTx(row)">
              <Trash2 class="h-3.5 w-3.5" />删除
            </GlassButton>
          </td>
        </template>
      </CrudTable>
    </template>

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
          <GlassInput
            :model-value="matForm.category"
            :options="[...MATERIAL_CATEGORIES.map((c) => ({ value: c, label: c })), ...(matForm.category && !MATERIAL_CATEGORIES.includes(matForm.category as never) ? [{ value: matForm.category, label: matForm.category }] : [])]"
            @update:model-value="(v) => patchMat('category', v)"
          />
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
        <GlassField label="条形码">
          <GlassInput :model-value="matForm.barcode" placeholder="扫码录入用，如 6901234567890" @update:model-value="(v) => patchMat('barcode', v)" />
        </GlassField>
        <GlassField label="辅助单位">
          <GlassInput :model-value="matForm.auxUnit" placeholder="如 1 箱 = 10 米" @update:model-value="(v) => patchMat('auxUnit', v)" />
        </GlassField>
        <GlassField label="参考采购价（元）">
          <GlassInput type="number" :model-value="matForm.refPrice" placeholder="询价记录，不影响账面成本" @update:model-value="(v) => patchMat('refPrice', v)" />
        </GlassField>
        <GlassField label="启用状态">
          <GlassInput
            :model-value="isMaterialEnabled(matForm as Material) ? 'enabled' : 'disabled'"
            :options="[{ value: 'enabled', label: '启用（可用于新单据）' }, { value: 'disabled', label: '停用（历史保留，不再新增业务）' }]"
            @update:model-value="(v) => patchMat('enabled', v === 'enabled')"
          />
        </GlassField>
        <GlassField label="备注" :span="2">
          <GlassInput type="textarea" :rows="2" :model-value="matForm.remark" @update:model-value="(v) => patchMat('remark', v)" />
        </GlassField>
      </div>
      <p v-if="dupHint" class="mt-2 rounded-[12px] bg-warn/10 px-3 py-2 text-[12px] text-warn">
        {{ dupHint }} —— 同一物料建议只留一条档案，避免库存被拆成两行
      </p>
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
            <p class="text-[12px] text-ink-4">当前库存</p>
            <p class="t-num text-[16px] font-semibold text-ink-1">{{ lifeMat.stock }}{{ lifeMat.unit }}</p>
          </div>
          <div class="glass rounded-[14px] py-2.5">
            <p class="text-[12px] text-ink-4">安全库存</p>
            <p class="t-num text-[16px] font-semibold text-ink-1">{{ lifeMat.safeStock }}{{ lifeMat.unit }}</p>
          </div>
          <div class="glass rounded-[14px] py-2.5">
            <p class="text-[12px] text-ink-4">库存价值</p>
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
              <button v-if="e.docCode" type="button" class="text-[12px] text-accent hover:opacity-70" @click="openDocByTx(e)"> · 单据 {{ e.docCode }}</button>
            </div>
            <div v-if="e.remark" class="mt-0.5 text-[12px] text-ink-4">{{ e.remark }}</div>
          </li>
        </ol>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="lifeOpen = false">关闭</GlassButton>
        <GlassButton v-if="canEdit('material') && lifeMat" variant="primary" @click="lifeOpen = false; openDoc('in', { materialId: lifeMat.id })">
          <ArrowDownToLine class="h-3.5 w-3.5" />入库
        </GlassButton>
      </template>
    </GlassSheet>

    <!-- 库存单据：入库单 / 出库单 -->
    <StockDocSheet
      :open="docOpen"
      :kind="docKind"
      :default-type="docType"
      :preset-material-id="docMaterial"
      :attach-txs="docAttach"
      @close="docOpen = false"
      @saved="onDocSaved"
    />
    <StockDocDetail
      :open="docDetailOpen"
      :doc="docDetail"
      :can-void="canEdit('material')"
      @close="docDetailOpen = false"
      @void="onVoidFromDetail"
    />

    <!-- 库存盘点 -->
    <GlassSheet :open="countOpen" title="库存盘点" subtitle="按实盘数调整账面，差异自动生成流水" @close="countOpen = false">
      <div class="space-y-3 px-5 pb-5">
        <GlassInput
          :model-value="countForm.materialId"
          :options="materials.map((m) => ({ value: m.id, label: `${m.name}${m.spec ? ` · ${m.spec}` : ''}（账面 ${m.stock}${m.unit}）` }))"
          label="物料"
          placeholder="搜索并选择物料"
          @update:model-value="onPickCountMat"
        />
        <div v-if="countMat" class="grid grid-cols-3 gap-2 rounded-xl bg-nv-1 px-3 py-2.5 text-center">
          <div>
            <p class="text-[12px] text-ink-4">账面</p>
            <p class="t-num text-[13px] text-ink-1">{{ countMat.stock }} {{ countMat.unit }}</p>
          </div>
          <div>
            <p class="text-[12px] text-ink-4">实盘</p>
            <p class="t-num text-[13px] text-accent">{{ countForm.realStock }} {{ countMat.unit }}</p>
          </div>
          <div>
            <p class="text-[12px] text-ink-4">差异</p>
            <p class="t-num text-[13px]" :class="countDiff === 0 ? 'text-ok' : countDiff > 0 ? 'text-warn' : 'text-risk'">
              {{ countDiff > 0 ? '+' : '' }}{{ countDiff }}
            </p>
          </div>
        </div>
        <GlassInput v-model="countForm.realStock" type="number" label="实盘数量" />
        <GlassInput v-model="countForm.remark" label="盘点备注" placeholder="选填，如 月末盘点 / 现场复核" />
        <p class="text-[12px] text-ink-4">盘盈记为进货、盘亏记为出库，均不挂项目、不计入项目成本，只调库存与流水。</p>
        <div class="flex items-center gap-2 pt-1">
          <GlassButton class="flex-1" @click="submitCount"><ClipboardCheck class="h-4 w-4" />确认盘点</GlassButton>
          <GlassButton variant="ghost" @click="countOpen = false">取消</GlassButton>
        </div>
      </div>
    </GlassSheet>
  </div>
</template>
