<script setup lang="ts">
/** 采购管理：申请 → 审批 → 到货 → 回写 BOM 到货率 + 多维筛选 + Excel 导出 */
import { computed, onMounted, ref, watch } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import { purchaseService } from '@/services/purchaseService'
import { materialService } from '@/services/materialService'
import { barcodeService } from '@/services/barcodeService'
import { bomService } from '@/services/bomService'
import { useLookups } from '@/composables/useLookups'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { useReportFilter } from '@/composables/useReportFilter'
import { PURCHASE_STATUS, labelOf } from '@/constants'
import { money, n2, TODAY } from '@/utils'
import type { BomItem, Material, PurchaseOrder, PurchaseOrderItem } from '@/models'
import { Download, Plus, RotateCcw, Search, Truck } from '@lucide/vue'
import { cmpText } from '@/utils/sort'

const { projName, projOptions } = useLookups()
const app = useAppStore()
const toast = useToast()

const orders = ref<PurchaseOrder[]>([])
const materials = ref<Material[]>([])
const itemsMap = ref<Record<string, PurchaseOrderItem[]>>({})
const bomMap = ref<Record<string, BomItem[]>>({})
const loading = ref(true)
const sel = ref<string>('')
const open = ref(false)

const form = ref<Partial<PurchaseOrder>>({})
const rows = ref<Partial<PurchaseOrderItem>[]>([])

const PURCHASE_STATUS_DICT = Object.fromEntries(PURCHASE_STATUS.map((s) => [s.value, s.label]))

/* ----------------------------- 多维筛选 + 导出 ----------------------------- */
const report = useReportFilter<PurchaseOrder>({
  title: '采购单',
  source: () => orders.value,
  keyword: (row, kw) =>
    [row.code, row.supplierName].some((v) => (v ?? '').toLowerCase().includes(kw)),
  predicates: [
    { key: 'status', field: 'status', label: '采购状态', dict: PURCHASE_STATUS_DICT },
    { key: 'supplierName', field: 'supplierName', label: '供应商', type: 'text' },
    { key: 'projectId', field: 'projectId', label: '所属项目' },
    { key: 'orderDate', field: 'orderDate', type: 'dateRange', label: '采购日期' },
  ],
})

async function load() {
  loading.value = true
  const [o, all, mats] = await Promise.all([purchaseService.list(), purchaseService.allItems(), materialService.list()])
  orders.value = o.sort((a, b) => cmpText(b.orderDate, a.orderDate))
  materials.value = mats
  itemsMap.value = Object.fromEntries(orders.value.map((x) => [x.id, all.filter((i) => i.orderId === x.id)]))
  loading.value = false
}
onMounted(load)

async function loadBom(projectId: string) {
  if (!projectId || bomMap.value[projectId]) return
  bomMap.value[projectId] = await bomService.byProject(projectId)
}
watch(() => form.value.projectId, (v) => void loadBom(v ?? ''))

const shown = computed(() => {
  const list = report.filtered.value
  return sel.value ? list.filter((o) => o.projectId === sel.value) : list
})

const PURCHASE_STATUS_OPTS = [{ value: '', label: '全部状态' }, ...PURCHASE_STATUS.map((s) => ({ value: s.value, label: s.label }))]

const stats = computed(() => {
  const list = shown.value
  const ids = new Set(list.map((o) => o.id))
  const own = Object.entries(itemsMap.value).filter(([k]) => ids.has(k)).flatMap(([, v]) => v)
  return {
    count: list.length,
    amount: n2(list.reduce((a, o) => a + o.amount, 0)),
    received: n2(own.reduce((a, i) => a + i.receivedQty * i.unitPrice, 0)),
    pending: list.filter((o) => o.status !== 'received' && o.status !== 'canceled').length,
  }
})

/* ----------------------------- 导出 ----------------------------- */
async function doExport() {
  if (!shown.value.length) {
    toast.warn('当前筛选条件下没有采购单数据可导出')
    return
  }
  const filename = await report.exportToExcel(
    (o) => ({
      采购单号: o.code,
      所属项目: projName(o.projectId),
      供应商: o.supplierName || '',
      采购日期: o.orderDate,
      预计到货: o.expectDate || '',
      金额: o.amount,
      状态: PURCHASE_STATUS_DICT[o.status] ?? o.status,
      商品种类: (itemsMap.value[o.id] ?? []).length,
      已到货金额: n2((itemsMap.value[o.id] ?? []).reduce((a, i) => a + i.receivedQty * i.unitPrice, 0)),
      备注: o.remark || '',
    }),
    {
      summary: [
        {
          项目: `${shown.value.length} / ${orders.value.length} 张采购单`,
          采购总额: stats.value.amount,
          已到货金额: stats.value.received,
          在途笔数: stats.value.pending,
          到货率: stats.value.amount > 0 ? n2((stats.value.received / stats.value.amount) * 100) + '%' : '0%',
        },
      ],
      remark: `当前项目 ${sel.value ? projName(sel.value) : '全部'} · 导出人 ${app.settings.operatorName || '系统'}`,
    },
  )
  toast.ok('已导出', filename)
}

function openCreate() {
  form.value = {
    projectId: sel.value || app.settings.currentProjectId || '',
    status: 'pending',
    orderDate: TODAY(),
    supplierId: '',
    supplierName: '',
    amount: 0,
  }
  rows.value = [blankRow()]
  open.value = true
}

/** 扫码加明细：命中物料 → 填名称/规格/单位/单价，数量取「每码件数」，之后可手改 */
const scan = ref('')
const scanning = ref(false)

async function scanAdd() {
  const key = scan.value.trim()
  if (!key || scanning.value) return
  scanning.value = true
  try {
    const hit = await barcodeService.resolve(key)
    if (!hit) {
      toast.warn(`没找到条码「${key}」`, '到 库存中心 → 物料档案 → 条码 里登记')
      scan.value = ''
      return
    }
    const m = hit.material
    const price = m.refPrice ?? m.unitPrice ?? 0
    const idx = rows.value.findIndex((r) => r.materialId === m.id)
    if (idx >= 0) {
      const row = rows.value[idx]!
      patchRow(idx, 'quantity', Number(row.quantity ?? 0) + hit.qty)
    } else {
      const filled: Partial<PurchaseOrderItem> = {
        materialId: m.id,
        name: m.name,
        spec: m.spec ?? '',
        unit: m.unit || '台',
        quantity: hit.qty,
        unitPrice: price,
        receivedQty: 0,
      }
      const emptyIdx = rows.value.findIndex((r) => !r.name?.trim() && !r.materialId)
      if (emptyIdx >= 0) rows.value = rows.value.map((r, i) => (i === emptyIdx ? { ...r, ...filled } : r))
      else rows.value = [...rows.value, filled]
    }
    toast.ok('已加入明细', `${m.name}${hit.kind === 'box' ? ` ×${hit.qty}` : ''}`)
    scan.value = ''
  } finally {
    scanning.value = false
  }
}

function blankRow(): Partial<PurchaseOrderItem> {
  return { name: '', spec: '', unit: '台', quantity: 1, unitPrice: 0, receivedQty: 0 }
}

function patchRow(i: number, key: keyof PurchaseOrderItem, value: unknown) {
  rows.value = rows.value.map((r, idx) => (idx === i ? { ...r, [key]: value } : r))
}

function pickBom(i: number, bomId: string) {
  const list = bomMap.value[form.value.projectId ?? ''] ?? []
  const b = list.find((x) => x.id === bomId)
  if (!b) return
  rows.value = rows.value.map((r, idx) =>
    idx === i ? { ...r, bomItemId: b.id, name: b.name, spec: b.spec || '', unit: b.unit, quantity: b.planQty, unitPrice: b.planPrice } : r,
  )
}

async function save() {
  const v = form.value
  if (!v.projectId) return toast.warn('请选择项目')
  if (!v.supplierName?.trim()) return toast.warn('请填写供应商')
  const valid = rows.value.filter((r) => r.name?.trim())
  if (!valid.length) return toast.warn('请至少添加一条明细')

  await purchaseService.createWithItems(
    {
      projectId: v.projectId,
      supplierId: v.supplierId,
      supplierName: v.supplierName.trim(),
      status: v.status ?? 'pending',
      orderDate: v.orderDate ?? TODAY(),
      expectDate: v.expectDate,
      applicantId: v.applicantId,
      remark: v.remark,
      code: '',
    },
    valid.map((r) => ({
      bomItemId: r.bomItemId,
      name: r.name!.trim(),
      spec: r.spec,
      unit: r.unit || '台',
      quantity: Number(r.quantity ?? 0),
      unitPrice: Number(r.unitPrice ?? 0),
      receivedQty: Number(r.receivedQty ?? 0),
      remark: r.remark,
    })),
  )
  toast.ok('采购单已创建')
  open.value = false
  await load()
}

async function approve(o: PurchaseOrder) {
  await purchaseService.update(o.id, { status: 'approved', approvedAt: TODAY() })
  toast.ok('已批准')
  await load()
}

async function receiveAll(o: PurchaseOrder) {
  for (const it of itemsMap.value[o.id] ?? []) {
    if (it.receivedQty < it.quantity) await purchaseService.receive(o.id, it.id, it.quantity - it.receivedQty)
  }
  toast.ok('已登记全部到货')
  await load()
}

async function remove(o: PurchaseOrder) {
  await purchaseService.remove(o.id)
  toast.info('已删除')
  await load()
}

const progressOf = (o: PurchaseOrder) => {
  const items = itemsMap.value[o.id] ?? []
  const plan = items.reduce((a, i) => a + i.quantity, 0)
  const got = items.reduce((a, i) => a + i.receivedQty, 0)
  return plan > 0 ? n2((got / plan) * 100) : 0
}

const suppliers = computed(() => {
  const map = new Map<string, { name: string; count: number; amount: number }>()
  for (const o of shown.value) {
    const cur = map.get(o.supplierName) ?? { name: o.supplierName, count: 0, amount: 0 }
    cur.count += 1
    cur.amount += o.amount
    map.set(o.supplierName, cur)
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount)
})

const bomOptions = computed(() => (bomMap.value[form.value.projectId ?? ''] ?? []).map((b) => ({ value: b.id, label: b.name })))
const matOptions = computed(() => materials.value.map((m) => ({ value: m.id, label: `${m.name}${m.spec ? ' ' + m.spec : ''}` })))
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="采购管理" :subtitle="`采购单 · 到货登记 · 供应商统计 · 当前筛选 ${shown.length} 张`">
      <template #actions>
        <GlassButton size="sm" variant="secondary" @click="doExport">
          <Download class="h-3.5 w-3.5" />导出 Excel
        </GlassButton>
        <GlassButton variant="primary" size="sm" @click="openCreate"><Plus class="h-4 w-4" />新建采购单</GlassButton>
      </template>
    </PageHeader>

    <section class="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <GlassStat label="采购单数" :value="String(stats.count)" unit="单" tone="accent" />
      <GlassStat label="采购金额" :value="money(stats.amount, true)" tone="violet" />
      <GlassStat label="已到货金额" :value="money(stats.received, true)" tone="ok" />
      <GlassStat label="未到货" :value="String(stats.pending)" unit="单" tone="warn" />
    </section>

    <!-- 多维筛选工具条 -->
    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[180px] flex-1">
          <GlassInput
            v-model="report.filterState.keyword"
            size="sm"
            type="search"
            placeholder="搜索单号 / 供应商"
          >
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassSegmented v-model="report.filterState.status" :options="PURCHASE_STATUS_OPTS" size="sm" scrollable />
        <GlassInput
          v-model="report.filterState.supplierName"
          size="sm"
          placeholder="供应商"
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
        <span class="text-[12px] text-ink-3">采购日期</span>
        <GlassInput
          :model-value="report.getDateRange('orderDate')[0]"
          type="date"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('orderDate', [String(v ?? ''), report.getDateRange('orderDate')[1]])"
        />
        <span class="text-[12px] text-ink-4">至</span>
        <GlassInput
          :model-value="report.getDateRange('orderDate')[1]"
          type="date"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('orderDate', [report.getDateRange('orderDate')[0], String(v ?? '')])"
        />
        <GlassButton size="xs" variant="ghost" @click="report.reset">
          <RotateCcw class="h-3.5 w-3.5" />重置筛选
        </GlassButton>
        <span class="ml-auto text-[12px] text-ink-3">共 {{ shown.length }} / {{ orders.length }} 张</span>
      </div>
    </GlassCard>

    <GlassSkeleton v-if="loading" :lines="6" />

    <div v-else class="space-y-3">
      <GlassCard title="采购单" padding="none" radius="xl">
        <GlassEmpty v-if="!shown.length" text="暂无采购单" />
        <div v-else class="scroll-thin overflow-x-auto">
          <table class="w-full min-w-[860px] text-[12.5px]">
            <thead>
              <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
                <th class="px-4 py-2.5">单号 / 供应商</th>
                <th class="px-4 py-2.5">项目</th>
                <th class="px-4 py-2.5 text-right">金额</th>
                <th class="px-4 py-2.5">下单日</th>
                <th class="w-[140px] px-4 py-2.5">到货</th>
                <th class="px-4 py-2.5">状态</th>
                <th class="w-[150px] px-4 py-2.5"></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="o in shown" :key="o.id" class="border-b border-nv-line last:border-0 hover:bg-nv-1">
                <td class="px-4 py-2.5">
                  <p class="t-num text-ink-1">{{ o.code }}</p>
                  <p class="text-[12px] text-ink-4">{{ o.supplierName }}</p>
                </td>
                <td class="px-4 py-2.5 text-ink-2">{{ projName(o.projectId) }}</td>
                <td class="t-num px-4 py-2.5 text-right font-medium text-ink-1">{{ money(o.amount) }}</td>
                <td class="t-num px-4 py-2.5 text-ink-3">{{ o.orderDate }}</td>
                <td class="px-4 py-2.5">
                  <div class="h-1.5 overflow-hidden rounded-full bg-nv-4">
                    <div class="h-full rounded-full bg-teal" :style="{ width: progressOf(o) + '%' }" />
                  </div>
                  <p class="t-num mt-0.5 text-[12px] text-ink-4">{{ progressOf(o) }}%</p>
                </td>
                <td class="px-4 py-2.5"><GlassBadge :label="labelOf(PURCHASE_STATUS, o.status)" size="xs" /></td>
                <td class="px-4 py-2.5 text-right">
                  <GlassButton v-if="o.status === 'pending'" size="sm" variant="ghost" @click="approve(o)">批准</GlassButton>
                  <GlassButton v-if="progressOf(o) < 100" size="sm" variant="ghost" @click="receiveAll(o)"><Truck class="h-3.5 w-3.5" /></GlassButton>
                  <button class="rounded-full p-1.5 text-ink-3 hover:bg-risk/10 hover:text-risk" @click="remove(o)">
                    <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </GlassCard>

      <GlassCard title="供应商统计" padding="lg">
        <GlassEmpty v-if="!suppliers.length" text="暂无数据" />
        <ul v-else class="space-y-2">
          <li v-for="s in suppliers" :key="s.name" class="flex items-center justify-between rounded-[16px] bg-nv-1 px-3.5 py-2.5">
            <span class="text-[13px] text-ink-1">{{ s.name }}</span>
            <span class="t-num text-[12.5px] text-ink-2">{{ s.count }} 单 · {{ money(s.amount, true) }}</span>
          </li>
        </ul>
      </GlassCard>
    </div>

    <GlassModal :open="open" title="新建采购单" subtitle="到货后自动回写设备清单到货率" width="820px" @close="open = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="项目" required>
          <GlassInput :model-value="form.projectId" :options="projOptions()" @update:model-value="form = { ...form, projectId: String($event ?? '') }" />
        </GlassField>
        <GlassField label="要求到货日">
          <GlassInput :model-value="form.expectDate" type="date" @update:model-value="form = { ...form, expectDate: String($event ?? '') }" />
        </GlassField>
        <GlassField label="供应商" required :span="2">
          <GlassInput :model-value="form.supplierName" placeholder="供应商名称" @update:model-value="form = { ...form, supplierName: String($event ?? '') }" />
        </GlassField>
      </div>

      <div class="mt-4">
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p class="text-[13px] font-medium text-ink-1">采购明细</p>
          <GlassButton size="sm" variant="secondary" @click="rows.push(blankRow())">添加行</GlassButton>
        </div>
        <div class="mb-2">
          <GlassInput
            v-model="scan"
            type="search"
            size="sm"
            placeholder="扫码枪扫条码 / 输物料编码后回车，自动加一行（数量可再手改）"
            @enter="scanAdd"
          />
          <p class="mt-1 text-[11.5px] text-ink-4">
            扫箱码会按整箱数量带入；同一物料重复扫，数量自动累加，觉得多了直接改下面的数量即可
          </p>
        </div>
        <div class="space-y-2">
          <div v-for="(r, i) in rows" :key="i" class="space-y-2 rounded-[16px] bg-nv-1 p-2.5">
            <div class="grid grid-cols-12 gap-2">
              <div class="col-span-12 sm:col-span-4">
                <GlassInput :model-value="r.bomItemId" :options="[{ value: '', label: '从清单选择…' }, ...bomOptions]" size="sm"
                  @update:model-value="pickBom(i, String($event ?? ''))" />
              </div>
              <div class="col-span-12 sm:col-span-4">
                <GlassInput :model-value="r.materialId" :options="[{ value: '', label: '关联库存物料…' }, ...matOptions]" size="sm" placeholder="关联物料"
                  @update:model-value="patchRow(i, 'materialId', $event ? String($event) : '')" />
              </div>
              <div class="col-span-12 sm:col-span-4">
                <GlassInput :model-value="r.name" size="sm" placeholder="名称" @update:model-value="patchRow(i, 'name', $event)" />
              </div>
            </div>
            <div class="grid grid-cols-12 gap-2">
              <div class="col-span-4 sm:col-span-3">
                <GlassInput :model-value="r.quantity" size="sm" type="number" placeholder="数量" @update:model-value="patchRow(i, 'quantity', Number($event ?? 0))" />
              </div>
              <div class="col-span-4 sm:col-span-3">
                <GlassInput :model-value="r.unitPrice" size="sm" type="number" placeholder="单价" @update:model-value="patchRow(i, 'unitPrice', Number($event ?? 0))" />
              </div>
              <div class="col-span-4 sm:col-span-3">
                <GlassInput :model-value="r.unit" size="sm" placeholder="单位" @update:model-value="patchRow(i, 'unit', $event)" />
              </div>
              <div class="col-span-12 sm:col-span-3">
                <GlassInput :model-value="r.spec" size="sm" placeholder="规格" @update:model-value="patchRow(i, 'spec', $event)" />
              </div>
            </div>
          </div>
        </div>
      </div>

      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">创建采购单</GlassButton>
      </template>
    </GlassModal>
  </div>
</template>
