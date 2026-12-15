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
import { db } from '@/database'
import { supplierPaymentService, type SupplierPayableRow } from '@/services/supplierPaymentService'
import { inventoryService } from '@/services/inventoryService'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { money, TODAY } from '@/utils'
import { cmpText } from '@/utils/sort'
import {
  SUPPLIER_PAY_METHODS,
  type Material,
  type PurchaseOrder,
  type SupplierPayment,
  type SupplierPayMethod,
} from '@/models'

const app = useAppStore()
const toast = useToast()

const payables = ref<SupplierPayableRow[]>([])
const payments = ref<SupplierPayment[]>([])
const orders = ref<PurchaseOrder[]>([])
const materials = ref<Material[]>([])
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

const totals = computed(() => ({
  purchase: payables.value.reduce((a, r) => a + r.purchaseAmount, 0),
  paid: payables.value.reduce((a, r) => a + r.paidAmount, 0),
  unpaid: payables.value.reduce((a, r) => a + Math.max(0, r.unpaidAmount), 0),
}))

const recentOrders = computed(() =>
  orders.value
    .filter((o) => o.status !== 'canceled' && o.status !== 'draft')
    .sort((a, b) => cmpText(b.orderDate, a.orderDate))
    .slice(0, 30),
)

async function load() {
  payables.value = await supplierPaymentService.payables()
  payments.value = await supplierPaymentService.listBySupplier()
  orders.value = await db.orders.toArray()
  materials.value = (await db.materials.toArray()).sort((a, b) => cmpText(a.name, b.name))
}
onMounted(load)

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
    <div class="grid gap-2 sm:grid-cols-3">
      <GlassCard padding="lg">
        <p class="text-[12px] text-ink-4">采购总额（有效订单）</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-ink-1">{{ money(totals.purchase) }}</p>
      </GlassCard>
      <GlassCard padding="lg">
        <p class="text-[12px] text-ink-4">已付供应商</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-ok">{{ money(totals.paid) }}</p>
      </GlassCard>
      <GlassCard padding="lg">
        <p class="text-[12px] text-ink-4">未付（应付）</p>
        <p class="t-num mt-1 text-[20px] font-semibold text-risk">{{ money(totals.unpaid) }}</p>
      </GlassCard>
    </div>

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
      <div v-else class="overflow-x-auto">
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
        <h3 class="text-[14px] font-semibold text-ink-1">采购单</h3>
        <GlassButton size="sm" variant="secondary" @click="createOpen = true">新建采购单</GlassButton>
      </div>
      <GlassEmpty v-if="!recentOrders.length" text="没有采购单" />
      <div v-else class="overflow-x-auto">
        <table class="w-full text-[13px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="py-2 pr-3 font-medium">单号</th>
              <th class="py-2 pr-3 font-medium">供应商</th>
              <th class="py-2 pr-3 font-medium">日期</th>
              <th class="py-2 pr-3 text-right font-medium">金额</th>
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
              <td class="py-2 pr-3">
                <GlassBadge
                  :label="ORDER_STATUS[o.status] ?? o.status"
                  :tone="o.status === 'received' ? 'ok' : o.status === 'partial' ? 'warn' : 'accent'"
                  size="xs"
                />
              </td>
              <td class="py-2">
                <GlassButton size="xs" variant="ghost" @click="openReturn(o)">退货</GlassButton>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </GlassCard>

    <GlassCard padding="lg">
      <h3 class="mb-2 text-[14px] font-semibold text-ink-1">付款记录</h3>
      <GlassEmpty v-if="!payments.length" text="还没有付款记录（入库不等于付款，付款要单独登记）" />
      <div v-else class="overflow-x-auto">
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