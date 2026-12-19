<script setup lang="ts">
/**
 * 采购与应付：采购单 → 到货入库 → 付款 → 退货，一条线看全。
 *
 * 关键区分（小公司最容易混的地方）：
 * - 入库 ≠ 付款：入库只影响库存，付款是另一件事，分开记才能算出真欠款；
 * - 退货 ≠ 报损：退货是退给供应商、货还有价值；报损是损失、进隔离再出账。
 */
import { computed, onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import PurchaseOrderSheet from '@/components/purchase/PurchaseOrderSheet.vue'
import PointDelivery from '@/components/PointDelivery.vue'
import { db } from '@/database'
import { supplierPaymentService, type PayableAgingRow, type SupplierPayableRow } from '@/services/supplierPaymentService'
import { inventoryService } from '@/services/inventoryService'
import { purchaseService } from '@/services/purchaseService'
import { costService } from '@/services/costService'
import { apiPost } from '@/data/remote'
import { usePermission } from '@/composables/usePermission'
import { useReportFilter } from '@/composables/useReportFilter'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { money, n2, TODAY } from '@/utils'
import { cmpText } from '@/utils/sort'
import { Download, Truck } from '@lucide/vue'
import {
  SUPPLIER_PAY_METHODS,
  type Material,
  type PurchaseOrder,
  type PurchaseOrderItem,
  type SupplierPayment,
  type SupplierPayMethod,
} from '@/models'

const app = useAppStore()
const toast = useToast()

const payables = ref<SupplierPayableRow[]>([])
const agingRows = ref<PayableAgingRow[]>([])
/** 采购费用（运费/装卸/安装）：记在成本表，按 sourceId 归到采购单 */
const charges = ref<Array<{ id: string; orderId: string; title: string; amount: number; date: string; note?: string }>>([])
const payments = ref<SupplierPayment[]>([])
const orders = ref<PurchaseOrder[]>([])
const materials = ref<Material[]>([])
const itemsMap = ref<Record<string, PurchaseOrderItem[]>>({})
const busy = ref(false)
const createOpen = ref(false)

const payForm = ref({
  open: false,
  supplierId: '',
  supplierName: '',
  orderId: '',
  orderCode: '',
  amount: '' as number | string,
  payDate: TODAY(),
  method: 'transfer' as SupplierPayMethod,
  remark: '',
})

const returnForm = ref({
  open: false,
  supplierId: '',
  supplierName: '',
  orderId: '',
  orderCode: '',
  materialId: '',
  quantity: '' as number | string,
  unitPrice: '' as number | string,
  remark: '',
})

/** 采购单状态中文（原列表直接显示 received 这类英文枚举） */
const ORDER_STATUS: Record<string, string> = {
  draft: '草稿',
  pending: '待审批',
  approved: '已审批',
  ordered: '已下单',
  partial: '部分到货',
  received: '已到货',
  canceled: '已取消',
}

const supplierOptions = computed(() => {
  const set = new Map<string, string>()
  for (const p of payables.value) if (p.supplierId) set.set(p.supplierId, p.supplierName)
  for (const o of orders.value) if (o.supplierId) set.set(o.supplierId, o.supplierName)
  return [...set.entries()].map(([value, label]) => ({ value, label }))
})

/** 账龄合计：四桶相加应等于「未付」，对不上说明有数据异常，页面会提示核对 */
const agingTotals = computed(() => {
  const acc = { b30: 0, b60: 0, b90: 0, b90p: 0, unpaid: 0, oldest: 0 }
  for (const r of agingRows.value) {
    acc.b30 += r.b30; acc.b60 += r.b60; acc.b90 += r.b90; acc.b90p += r.b90p
    acc.unpaid += r.unpaid
    if (r.oldestDays > acc.oldest) acc.oldest = r.oldestDays
  }
  return {
    b30: n2(acc.b30), b60: n2(acc.b60), b90: n2(acc.b90), b90p: n2(acc.b90p),
    unpaid: n2(acc.unpaid), oldest: acc.oldest,
  }
})

const totals = computed(() => ({
  purchase: payables.value.reduce((a, r) => a + r.purchaseAmount, 0),
  paid: payables.value.reduce((a, r) => a + r.paidAmount, 0),
  unpaid: payables.value.reduce((a, r) => a + Math.max(0, r.unpaidAmount), 0),
}))

/** 每张采购单已登记的费用合计 */
function chargeOfOrder(orderId: string): number {
  return n2(charges.value.filter((c) => c.orderId === orderId).reduce((a, c) => a + c.amount, 0))
}
/** 含费用后的到货成本（货款 + 费用），用于看真实单位成本 */
function landedCostOf(o: PurchaseOrder): number {
  return n2((o.amount ?? 0) + chargeOfOrder(o.id))
}
/** 费用登记弹窗 */
const chargeForm = ref<{ open: boolean; order?: PurchaseOrder; kind: 'transport' | 'other' | 'install'; amount: string; date: string; remark: string }>({
  open: false, kind: 'transport', amount: '', date: TODAY(), remark: '',
})
const CHARGE_KINDS = [
  { value: 'transport', label: '运费 / 装卸', category: 'transport' as const },
  { value: 'install', label: '安装 / 吊装', category: 'other' as const },
  { value: 'other', label: '其他杂费', category: 'other' as const },
]
function openCharge(o: PurchaseOrder) {
  chargeForm.value = { open: true, order: o, kind: 'transport', amount: '', date: TODAY(), remark: '' }
}
async function submitCharge() {
  const o = chargeForm.value.order
  const amount = Number(chargeForm.value.amount)
  if (!o) return
  if (!(amount > 0)) {
    toast.warn('费用金额必须大于 0')
    return
  }
  const kind = CHARGE_KINDS.find((k) => k.value === chargeForm.value.kind) ?? CHARGE_KINDS[0]!
  busy.value = true
  try {
    await costService.create({
      projectId: o.projectId,
      category: kind.category,
      amount,
      date: chargeForm.value.date,
      title: `采购费用·${kind.label}（${o.code}）`,
      remark: chargeForm.value.remark || undefined,
      sourceType: 'purchaseCharge',
      sourceId: o.id,
      origin: 'manual',
    } as never)
    toast.ok('费用已登记', `计入项目成本 · 可分摊到 ${itemsMap.value[o.id]?.length ?? 0} 行明细`)
    chargeForm.value.open = false
    await load()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '登记失败')
  } finally {
    busy.value = false
  }
}

const recentOrders = computed(() =>
  orders.value
    .filter((o) => o.status !== 'canceled' && o.status !== 'draft')
    .sort((a, b) => cmpText(b.orderDate, a.orderDate))
    .slice(0, 30),
)

async function load() {
  payables.value = await supplierPaymentService.payables()
  agingRows.value = await supplierPaymentService.aging()
  const costRows = (await db.costs.toArray()).filter((c) => c.sourceType === 'purchaseCharge' && c.sourceId)
  charges.value = costRows.map((c) => ({
    id: c.id,
    orderId: String(c.sourceId),
    title: c.title,
    amount: Number(c.amount) || 0,
    date: c.date,
    note: c.remark,
  }))
  payments.value = await supplierPaymentService.listBySupplier()
  orders.value = await db.orders.toArray()
  materials.value = (await db.materials.toArray()).sort((a, b) => cmpText(a.name, b.name))
  const all = await purchaseService.allItems()
  itemsMap.value = Object.fromEntries(orders.value.map((o) => [o.id, all.filter((i) => i.orderId === o.id)]))
}
onMounted(load)

/* ---------------- 旧「采购管理」并入后的能力：审批 / 到货入库 / 导出 ---------------- */
const { canEdit } = usePermission()

/** 单据进度：已到货数量 / 计划数量 */
function progressOf(o: PurchaseOrder): number {
  const items = itemsMap.value[o.id] ?? []
  const plan = items.reduce((a, i) => a + i.quantity, 0)
  const got = items.reduce((a, i) => a + i.receivedQty, 0)
  return plan > 0 ? n2((got / plan) * 100) : 0
}

const canReceive = (o: PurchaseOrder) =>
  canEdit('purchase') && canEdit('material') && progressOf(o) < 100 && !['draft', 'pending', 'canceled'].includes(o.status)

async function approve(o: PurchaseOrder, action: 'approve' | 'reject' = 'approve') {
  if (o.pointSource) {
    try {
      await apiPost('/orders/decision', { projectId: o.projectId, id: o.id, action })
      toast.ok(action === 'approve' ? '采购已批准' : '采购已驳回')
      await load()
    } catch (e) {
      toast.warn(e instanceof Error ? e.message : '采购审批失败，请刷新核对')
    }
    return
  }
  await purchaseService.update(o.id, { status: 'approved', approvedAt: TODAY() })
  toast.ok('已批准')
  await load()
}

const receiving = ref(false)
async function receiveAll(o: PurchaseOrder) {
  if (receiving.value) return
  receiving.value = true
  try {
    const pending = (itemsMap.value[o.id] ?? [])
      .map((it) => ({ ...it, quantity: it.quantity - it.receivedQty }))
      .filter((it) => it.quantity > 0)
    if (!pending.length) {
      toast.info('这单没有待入库数量')
      return
    }
    const lines: (PurchaseOrderItem & { serials?: string[] })[] = []
    for (const row of pending) {
      if (['台', '套'].includes(row.unit)) {
        const input = window.prompt(`${row.name} · ${row.quantity}${row.unit}，请输入厂家 SN，以空格或逗号分隔。暂未取得可留空。`, '')
        if (input === null) return
        lines.push({ ...row, serials: input.trim() ? input.trim().split(/[\s,，、;；]+/) : undefined })
      } else lines.push(row)
    }
    await purchaseService.receiveLines(o.id, lines)
    toast.ok('到货已登记，入库单已生成')
    await load()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '入库失败，请核对采购明细')
  } finally {
    receiving.value = false
  }
}

const exp = useReportFilter<PurchaseOrder>({
  title: '采购单',
  source: () => recentOrders.value,
  keyword: (row, kw) => [row.code, row.supplierName].some((v) => (v ?? '').toLowerCase().includes(kw)),
  predicates: [],
})

async function doExport() {
  const list = recentOrders.value
  if (!list.length) {
    toast.warn('没有采购单可导出')
    return
  }
  const filename = await exp.exportToExcel(
    (o) => {
      const items = itemsMap.value[o.id] ?? []
      return {
        采购单号: o.code,
        供应商: o.supplierName || '',
        采购日期: o.orderDate,
        预计到货: o.expectDate || '',
        金额: o.amount,
        状态: ORDER_STATUS[o.status] ?? o.status,
        商品种类: items.length,
        已到货金额: n2(items.reduce((a, i) => a + i.receivedQty * i.unitPrice, 0)),
        到货率: `${progressOf(o)}%`,
        备注: o.remark || '',
      }
    },
    {
      summary: [
        {
          张数: list.length,
          采购总额: n2(list.reduce((a, o) => a + o.amount, 0)),
          已到货金额: n2(
            list.reduce(
              (a, o) => a + (itemsMap.value[o.id] ?? []).reduce((s, i) => s + i.receivedQty * i.unitPrice, 0),
              0,
            ),
          ),
        },
      ],
      remark: `导出人 ${app.settings.operatorName || '系统'}`,
    },
  )
  toast.ok('已导出', filename)
}

function openPay(row?: SupplierPayableRow) {
  payForm.value = {
    open: true,
    supplierId: row?.supplierId ?? '',
    supplierName: row?.supplierName ?? '',
    orderId: '',
    orderCode: '',
    amount: row ? Math.max(0, row.unpaidAmount) : '',
    payDate: TODAY(),
    method: 'transfer',
    remark: '',
  }
}

async function submitPay() {
  const amount = Number(payForm.value.amount)
  if (!(amount > 0)) {
    toast.warn('付款金额必须大于 0')
    return
  }
  if (!payForm.value.supplierName) {
    toast.warn('请选择供应商')
    return
  }
  busy.value = true
  try {
    await supplierPaymentService.create({
      supplierId: payForm.value.supplierId || undefined,
      supplierName: payForm.value.supplierName,
      orderId: payForm.value.orderId || undefined,
      orderCode: payForm.value.orderCode || undefined,
      amount,
      payDate: payForm.value.payDate,
      method: payForm.value.method,
      operator: app.settings.operatorName || '财务',
      remark: payForm.value.remark || undefined,
    })
    toast.ok('付款已登记', money(amount))
    payForm.value.open = false
    await load()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '登记失败')
  } finally {
    busy.value = false
  }
}

const returnSN=ref('')
const creditConfirmed = ref(false)
function openReturn(order?: PurchaseOrder) {
  returnSN.value=''
  creditConfirmed.value=false
  returnForm.value = {
    open: true,
    supplierId: order?.supplierId ?? '',
    supplierName: order?.supplierName ?? '',
    orderId: order?.id ?? '',
    orderCode: order?.code ?? '',
    materialId: '',
    quantity: '',
    unitPrice: '',
    remark: '',
  }
}

async function submitReturn() {
  if (!returnForm.value.materialId) {
    toast.warn('请选择要退回的物料')
    return
  }
  const qty = Number(returnForm.value.quantity)
  if (!(qty > 0)) {
    toast.warn('退货数量必须大于 0')
    return
  }
  busy.value = true
  try {
    const doc = await inventoryService.purchaseReturn({
      credit:creditConfirmed.value,
      supplierId: returnForm.value.supplierId || undefined,
      supplierName: returnForm.value.supplierName || undefined,
      orderId: returnForm.value.orderId || undefined,
      orderCode: returnForm.value.orderCode || undefined,
      lines: [
        {
          materialId: returnForm.value.materialId,
          quantity: qty,
          serials:returnSN.value.trim()?returnSN.value.trim().split(/[\s,，、;；]+/):undefined,
          unitPrice: Number(returnForm.value.unitPrice) || undefined,
        },
      ],
      operator: app.settings.operatorName || '库管',
      remark: returnForm.value.remark || undefined,
    })
    toast.ok(`退货单 ${doc.code} 已生成`, '大库库存已扣减')
    returnForm.value.open = false
    await load()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '退货失败')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="space-y-3">
    <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <GlassCard padding="lg">
        <p class="text-[12px] text-ink-4">采购总额（有效订单）</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-ink-1">{{ money(totals.purchase) }}</p>
      </GlassCard>
      <GlassCard padding="lg">
        <p class="text-[12px] text-ink-4">已付供应商</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-ok">{{ money(totals.paid) }}</p>
      </GlassCard>
      <GlassCard padding="lg" class="col-span-2 sm:col-span-1">
        <p class="text-[12px] text-ink-4">未付（应付）</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-risk">{{ money(totals.unpaid) }}</p>
      </GlassCard>
    </div>

    <!-- 应付账龄：按 FIFO 冲销后落到 30/60/90/90+ 四桶 -->
    <GlassCard v-if="agingTotals.unpaid > 0" padding="lg">
      <template #header>
        <div>
          <h3 class="text-[14px] font-semibold text-ink-1">应付账龄</h3>
          <p class="mt-0.5 text-[12px] text-ink-4">付款按先进先出抵最早订单；最老一笔已欠 {{ agingTotals.oldest }} 天</p>
        </div>
      </template>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div class="rounded-[12px] bg-nv-2/60 px-3 py-2">
          <p class="text-[11.5px] text-ink-4">0–30 天</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-ink-1">{{ money(agingTotals.b30) }}</p>
        </div>
        <div class="rounded-[12px] bg-nv-2/60 px-3 py-2">
          <p class="text-[11.5px] text-ink-4">31–60 天</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-warn">{{ money(agingTotals.b60) }}</p>
        </div>
        <div class="rounded-[12px] bg-nv-2/60 px-3 py-2">
          <p class="text-[11.5px] text-ink-4">61–90 天</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-warn">{{ money(agingTotals.b90) }}</p>
        </div>
        <div class="rounded-[12px] bg-risk/8 px-3 py-2">
          <p class="text-[11.5px] text-ink-4">90 天以上</p>
          <p class="t-num mt-0.5 text-[15px] font-semibold text-risk">{{ money(agingTotals.b90p) }}</p>
        </div>
      </div>
      <p v-if="Math.abs(agingTotals.b30 + agingTotals.b60 + agingTotals.b90 + agingTotals.b90p - agingTotals.unpaid) > 0.02"
         class="mt-2 text-[11.5px] text-warn">账龄合计与未付金额有差异，请核对是否有跨供应商付款或重复付款</p>
      <ul v-if="agingRows.some(r => r.b90p > 0)" class="mt-2.5 space-y-1">
        <li v-for="r in agingRows.filter(x => x.b90p > 0)" :key="r.key" class="flex items-center justify-between gap-2 text-[12px]">
          <span class="min-w-0 truncate text-ink-2">{{ r.supplierName }}</span>
          <span class="t-num shrink-0 text-risk">90 天以上 {{ money(r.b90p) }} · 最老 {{ r.oldestDays }} 天</span>
        </li>
      </ul>
    </GlassCard>

    <GlassCard padding="lg">
      <template #header>
        <div class="flex w-full flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-[14px] font-semibold text-ink-1">按供应商汇总</h3>
            <p class="mt-0.5 text-[12px] text-ink-4">未付 = 有效订单 − 已确认退货抵款 − 实付；负数表示预付或多付</p>
          </div>
          <div class="flex gap-2">
            <GlassButton size="xs" variant="ghost" @click="openReturn()">采购退货</GlassButton>
            <GlassButton size="xs" variant="primary" @click="openPay()">登记付款</GlassButton>
          </div>
        </div>
      </template>
      <GlassEmpty v-if="!payables.length" text="还没有采购单，先在「采购管理」下单，到货后入库" />
      <!-- 手机：供应商卡片，未付金额打头 -->
      <div v-if="payables.length" class="space-y-2 sm:hidden">
        <div v-for="r in payables" :key="r.key" class="rounded-[14px] border border-glass-line/70 bg-nv-1 p-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="truncate text-[13px] font-medium text-ink-1">{{ r.supplierName }}</p>
              <p class="mt-0.5 text-[12px] text-ink-4">未付 · 共 {{ r.orderCount }} 单</p>
            </div>
            <p class="t-num shrink-0 text-[15px] font-semibold" :class="r.unpaidAmount > 0 ? 'text-risk' : 'text-ink-3'">
              {{ money(r.unpaidAmount) }}
            </p>
          </div>
          <div class="mt-2 flex items-end justify-between gap-2 text-[12px]">
            <div>
              <p class="text-ink-4">采购额</p>
              <p class="t-num text-ink-2">{{ money(r.purchaseAmount) }}</p>
              <p v-if="r.creditAmount" class="t-num text-ink-4">抵款 {{ money(r.creditAmount) }}</p>
            </div>
            <div>
              <p class="text-ink-4">已付</p>
              <p class="t-num text-ok">{{ money(r.paidAmount) }}</p>
            </div>
            <GlassButton size="xs" variant="ghost" @click="openPay(r)">付款</GlassButton>
          </div>
        </div>
      </div>
      <div v-if="payables.length" class="hidden overflow-x-auto sm:block">
        <table class="w-full text-[13px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="py-2 pr-3 font-medium">供应商</th>
              <th class="py-2 pr-3 text-right font-medium">采购额</th>
              <th class="py-2 pr-3 text-right font-medium">已付</th>
              <th class="py-2 pr-3 text-right font-medium">未付</th>
              <th class="py-2 pr-3 text-right font-medium">订单数</th>
              <th class="py-2 font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in payables" :key="r.key" class="border-b border-glass-line/60">
              <td class="py-2 pr-3 text-ink-1">{{ r.supplierName }}</td>
              <td class="t-num py-2 pr-3 text-right">{{ money(r.purchaseAmount) }}<div v-if="r.creditAmount" class="text-xs text-ink-3">抵款 {{ money(r.creditAmount) }}</div></td>
              <td class="t-num py-2 pr-3 text-right text-ok">{{ money(r.paidAmount) }}</td>
              <td class="t-num py-2 pr-3 text-right" :class="r.unpaidAmount > 0 ? 'text-risk' : 'text-ink-3'">
                {{ money(r.unpaidAmount) }}
              </td>
              <td class="t-num py-2 pr-3 text-right text-ink-3">{{ r.orderCount }}</td>
              <td class="py-2">
                <GlassButton size="xs" variant="ghost" @click="openPay(r)">付款</GlassButton>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </GlassCard>

    <GlassCard padding="lg">
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="text-[14px] font-semibold text-ink-1">采购单</h3>
          <p class="mt-0.5 text-[12px] text-ink-4">申请 → 审批 → 到货入库 → 付款 → 退货，都在这一页走完</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <PointDelivery step="purchase" @saved="load" />
          <GlassButton size="sm" variant="secondary" @click="doExport">
            <Download class="h-3.5 w-3.5" />导出 Excel
          </GlassButton>
          <GlassButton size="sm" variant="secondary" @click="createOpen = true">新建采购单</GlassButton>
        </div>
      </div>
      <GlassEmpty v-if="!recentOrders.length" text="没有采购单" />
      <!-- 手机：采购单卡片 -->
      <div v-if="recentOrders.length" class="space-y-2 sm:hidden">
        <div v-for="o in recentOrders" :key="o.id" class="rounded-[14px] border border-glass-line/70 bg-nv-1 p-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="t-num truncate text-[13px] font-medium text-ink-1">{{ o.code }}</p>
              <p class="mt-0.5 truncate text-[12px] text-ink-3">{{ o.supplierName }}</p>
            </div>
            <GlassBadge
              :label="ORDER_STATUS[o.status] ?? o.status"
              :tone="o.status === 'received' ? 'ok' : o.status === 'partial' ? 'warn' : 'accent'"
              size="xs"
            />
          </div>
          <div class="mt-2 flex items-center justify-between gap-2">
            <p class="t-num text-[12px] text-ink-4">{{ o.orderDate }}</p>
            <p class="t-num text-[15px] font-semibold text-ink-1">{{ chargeOfOrder(o.id) ? money(landedCostOf(o)) : money(o.amount) }}</p>
          </div>
          <p v-if="chargeOfOrder(o.id)" class="mt-0.5 text-[11px] text-ink-4">含费用 {{ money(chargeOfOrder(o.id)) }}（货款 {{ money(o.amount) }}）</p>
          <div class="mt-2 flex flex-wrap gap-1.5">
            <GlassButton v-if="canEdit('purchase') && o.status === 'pending'" size="xs" variant="ghost" @click="approve(o)">批准</GlassButton>
            <GlassButton v-if="canEdit('purchase') && o.status === 'pending'" size="xs" variant="ghost" @click="approve(o, 'reject')">驳回</GlassButton>
            <GlassButton v-if="canReceive(o)" size="xs" variant="ghost" @click="receiveAll(o)">
              <Truck class="h-3.5 w-3.5" />到货入库
            </GlassButton>
            <GlassButton size="xs" variant="ghost" @click="openReturn(o)">退货</GlassButton>
            <GlassButton v-if="canEdit('purchase')" size="xs" variant="ghost" @click="openCharge(o)">费用</GlassButton>
          </div>
        </div>
      </div>
      <div v-if="recentOrders.length" class="hidden overflow-x-auto sm:block">
        <table class="w-full text-[13px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="py-2 pr-3 font-medium">单号</th>
              <th class="py-2 pr-3 font-medium">供应商</th>
              <th class="py-2 pr-3 font-medium">日期</th>
              <th class="py-2 pr-3 text-right font-medium">金额</th>
              <th class="py-2 pr-3 text-right font-medium">费用</th>
              <th class="py-2 pr-3 text-right font-medium">到货成本</th>
              <th class="py-2 pr-3 font-medium">状态</th>
              <th class="py-2 font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="o in recentOrders" :key="o.id" class="border-b border-glass-line/60">
              <td class="py-2 pr-3 text-ink-3">{{ o.code }}</td>
              <td class="py-2 pr-3 text-ink-1">{{ o.supplierName }}</td>
              <td class="t-num py-2 pr-3 text-ink-3">{{ o.orderDate }}</td>
              <td class="t-num py-2 pr-3 text-right">{{ money(o.amount) }}</td>
              <td class="t-num py-2 pr-3 text-right" :class="chargeOfOrder(o.id) ? 'text-ink-2' : 'text-ink-4'">{{ chargeOfOrder(o.id) ? money(chargeOfOrder(o.id)) : '—' }}</td>
              <td class="t-num py-2 pr-3 text-right font-medium" :title="'货款 + 费用，按明细金额比例分摊'">{{ money(landedCostOf(o)) }}</td>
              <td class="py-2 pr-3">
                <GlassBadge
                  :label="ORDER_STATUS[o.status] ?? o.status"
                  :tone="o.status === 'received' ? 'ok' : o.status === 'partial' ? 'warn' : 'accent'"
                  size="xs"
                />
              </td>
              <td class="py-2">
                <div class="flex flex-wrap gap-1">
                  <GlassButton
                    v-if="canEdit('purchase') && o.status === 'pending'"
                    size="xs"
                    variant="ghost"
                    @click="approve(o)"
                  >批准</GlassButton>
                  <GlassButton
                    v-if="canEdit('purchase') && o.status === 'pending'"
                    size="xs"
                    variant="ghost"
                    @click="approve(o, 'reject')"
                  >驳回</GlassButton>
                  <GlassButton v-if="canReceive(o)" size="xs" variant="ghost" @click="receiveAll(o)">
                    <Truck class="h-3.5 w-3.5" />到货入库
                  </GlassButton>
                  <GlassButton size="xs" variant="ghost" @click="openReturn(o)">退货</GlassButton>
                  <GlassButton v-if="canEdit('purchase')" size="xs" variant="ghost" @click="openCharge(o)">费用</GlassButton>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </GlassCard>

    <GlassCard padding="lg">
      <h3 class="mb-2 text-[14px] font-semibold text-ink-1">付款记录</h3>
      <GlassEmpty v-if="!payments.length" text="还没有付款记录（入库不等于付款，付款要单独登记）" />
      <!-- 手机：付款卡片 -->
      <div v-if="payments.length" class="space-y-2 sm:hidden">
        <div v-for="p in payments.slice(0, 50)" :key="p.id" class="rounded-[14px] border border-glass-line/70 bg-nv-1 p-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="truncate text-[13px] font-medium text-ink-1">{{ p.supplierName }}</p>
              <p class="t-num mt-0.5 text-[12px] text-ink-4">{{ p.payDate }} · {{ p.orderCode || '未关联单' }}</p>
            </div>
            <p class="t-num shrink-0 text-[15px] font-semibold text-ok">{{ money(p.amount) }}</p>
          </div>
          <p class="mt-1.5 text-[12px] text-ink-4">
            {{ SUPPLIER_PAY_METHODS.find((m) => m.value === p.method)?.label ?? p.method }}
            <span v-if="p.remark"> · {{ p.remark }}</span>
          </p>
        </div>
      </div>
      <div v-if="payments.length" class="hidden overflow-x-auto sm:block">
        <table class="w-full text-[13px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="py-2 pr-3 font-medium">日期</th>
              <th class="py-2 pr-3 font-medium">供应商</th>
              <th class="py-2 pr-3 font-medium">关联单</th>
              <th class="py-2 pr-3 font-medium">方式</th>
              <th class="py-2 pr-3 text-right font-medium">金额</th>
              <th class="py-2 font-medium">备注</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in payments.slice(0, 50)" :key="p.id" class="border-b border-glass-line/60">
              <td class="t-num py-2 pr-3 text-ink-3">{{ p.payDate }}</td>
              <td class="py-2 pr-3 text-ink-1">{{ p.supplierName }}</td>
              <td class="py-2 pr-3 text-ink-3">{{ p.orderCode || '—' }}</td>
              <td class="py-2 pr-3 text-ink-3">
                {{ SUPPLIER_PAY_METHODS.find((m) => m.value === p.method)?.label ?? p.method }}
              </td>
              <td class="t-num py-2 pr-3 text-right text-ok">{{ money(p.amount) }}</td>
              <td class="py-2 text-ink-4">{{ p.remark || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </GlassCard>

    <GlassModal :open="chargeForm.open" title="采购费用" subtitle="运费、装卸、安装等，计入项目成本并可分摊到明细" width="480px" @close="chargeForm.open = false">
      <div class="space-y-3">
        <p v-if="chargeForm.order" class="rounded-[10px] bg-nv-2/70 px-2.5 py-2 text-[12px] text-ink-3">
          {{ chargeForm.order.code }} · 货款 {{ money(chargeForm.order.amount) }} ·
          已登记费用 {{ money(chargeOfOrder(chargeForm.order.id)) }}
        </p>
        <GlassField label="费用类型">
          <select v-model="chargeForm.kind" class="h-10 w-full rounded-[10px] border border-glass-line bg-nv-2 px-2.5 text-[13px]">
            <option v-for="k in CHARGE_KINDS" :key="k.value" :value="k.value">{{ k.label }}</option>
          </select>
        </GlassField>
        <div class="grid grid-cols-2 gap-3">
          <GlassField label="金额（元）"><GlassInput v-model="chargeForm.amount" type="number" placeholder="0.00" /></GlassField>
          <GlassField label="发生日期"><GlassInput v-model="chargeForm.date" type="date" /></GlassField>
        </div>
        <GlassField label="备注（可选）"><GlassInput v-model="chargeForm.remark" placeholder="如：3 车运费 1200 元" /></GlassField>
        <p class="text-[11.5px] text-ink-4">保存后计入该项目成本；分摊只在展示与打印时按明细金额比例计算，不改变库存均价。</p>
        <div class="flex justify-end gap-2">
          <GlassButton size="sm" variant="ghost" @click="chargeForm.open = false">取消</GlassButton>
          <GlassButton size="sm" variant="primary" :disabled="busy" @click="submitCharge">{{ busy ? '保存中…' : '保存' }}</GlassButton>
        </div>
      </div>
    </GlassModal>

    <GlassModal :open="payForm.open" title="登记付款" subtitle="付款与入库分开记：入库不代表已付款" width="560px" @close="payForm.open = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="供应商" required>
          <GlassInput
            :model-value="payForm.supplierId"
            :options="[{ value: '', label: '请选择供应商' }, ...supplierOptions]"
            @update:model-value="
              (v) => {
                const id = String(v ?? '')
                payForm.supplierId = id
                payForm.supplierName = supplierOptions.find((s) => s.value === id)?.label ?? ''
              }
            "
          />
        </GlassField>
        <GlassField label="付款金额" required>
          <GlassInput v-model="payForm.amount" type="number" placeholder="0.00" />
        </GlassField>
        <GlassField label="付款日期">
          <GlassInput v-model="payForm.payDate" type="date" />
        </GlassField>
        <GlassField label="付款方式">
          <GlassInput
            :model-value="payForm.method"
            :options="SUPPLIER_PAY_METHODS.map((m) => ({ value: m.value, label: m.label }))"
            @update:model-value="(v) => (payForm.method = String(v ?? 'transfer') as SupplierPayMethod)"
          />
        </GlassField>
        <GlassField label="关联采购单（可选）">
          <GlassInput
            :model-value="payForm.orderId"
            :options="[
              { value: '', label: '不指定（按往来款）' },
              ...recentOrders.map((o) => ({ value: o.id, label: `${o.code} · ${o.supplierName}` })),
            ]"
            @update:model-value="
              (v) => {
                payForm.orderId = String(v ?? '')
                payForm.orderCode = recentOrders.find((o) => o.id === payForm.orderId)?.code ?? ''
              }
            "
          />
        </GlassField>
        <GlassField label="备注">
          <GlassInput v-model="payForm.remark" placeholder="转账流水号 / 说明" />
        </GlassField>
      </div>
      <template #footer>
        <div class="flex justify-end gap-2">
          <GlassButton size="sm" variant="ghost" @click="payForm.open = false">取消</GlassButton>
          <GlassButton size="sm" variant="primary" :loading="busy" @click="submitPay">确认付款</GlassButton>
        </div>
      </template>
    </GlassModal>

    <GlassModal
      :open="returnForm.open"
      title="采购退货"
      subtitle="退回供应商后大库库存减少；与「报损」不同，退货不计项目损失"
      width="560px"
      @close="returnForm.open = false"
    >
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="物料" required>
          <GlassInput
            :model-value="returnForm.materialId"
            :options="[{ value: '', label: '请选择物料' }, ...materials.map((m) => ({ value: m.id, label: `${m.name}（${m.unit}）` }))]"
            @update:model-value="(v) => (returnForm.materialId = String(v ?? ''))"
          />
        </GlassField>
        <GlassField label="厂家 SN（已登记设备）"><GlassInput v-model="returnSN" placeholder="多个序列号用空格分隔" /></GlassField>
        <GlassField label="退货数量" required>
          <GlassInput v-model="returnForm.quantity" type="number" placeholder="0" />
        </GlassField>
        <GlassField label="退货单价">
          <GlassInput v-model="returnForm.unitPrice" type="number" placeholder="默认取均价" />
        </GlassField>
        <label v-if="returnForm.orderId" class="flex items-center gap-2 py-3 text-sm"><input v-model="creditConfirmed" type="checkbox" />供应商已确认按退货金额抵款（{{returnForm.orderCode}}）</label>
        <p class="text-sm text-ink-3" v-if="!creditConfirmed">仅登记退货，不扣减应付。确认抵款时请从对应采购单发起。</p>
        <GlassField label="供应商">
          <GlassInput :disabled="!!returnForm.orderId" v-model="returnForm.supplierName" placeholder="供应商名称" />
        </GlassField>
        <GlassField label="备注">
          <GlassInput v-model="returnForm.remark" placeholder="如：到货 3 台外壳破损，退回换货" />
        </GlassField>
      </div>
      <template #footer>
        <div class="flex justify-end gap-2">
          <GlassButton size="sm" variant="ghost" @click="returnForm.open = false">取消</GlassButton>
          <GlassButton size="sm" variant="primary" :loading="busy" @click="submitReturn">确认退货</GlassButton>
        </div>
      </template>
    </GlassModal>

    <PurchaseOrderSheet :open="createOpen" :default-project-id="app.settings.currentProjectId" @close="createOpen = false" @saved="load" />
  </div>
</template>