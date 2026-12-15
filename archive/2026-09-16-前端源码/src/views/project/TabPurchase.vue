<script setup lang="ts">
/** 项目采购：审批 → 到货登记 → 回写 BOM 到货率（P1-2） */
import { onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { purchaseService } from '@/services/purchaseService'
import { useToast } from '@/composables/useToast'
import { PURCHASE_STATUS, labelOf } from '@/constants'
import { money, n2 } from '@/utils'
import type { Project, PurchaseOrder, PurchaseOrderItem } from '@/models'
import { Truck } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const toast = useToast()

const orders = ref<PurchaseOrder[]>([])
const itemsMap = ref<Record<string, PurchaseOrderItem[]>>({})
const loading = ref(true)

async function load() {
  loading.value = true
  orders.value = await purchaseService.byProject(props.projectId)
  const all = await purchaseService.allItems()
  itemsMap.value = Object.fromEntries(orders.value.map((o) => [o.id, all.filter((i) => i.orderId === o.id)]))
  loading.value = false
}
onMounted(load)

async function approve(o: PurchaseOrder) {
  await purchaseService.update(o.id, { status: 'approved', approvedAt: new Date().toISOString().slice(0, 10) })
  toast.ok('已批准')
  await load()
}

async function receiveAll(o: PurchaseOrder) {
  const items = itemsMap.value[o.id] ?? []
  for (const it of items) {
    if (it.receivedQty < it.quantity) await purchaseService.receive(o.id, it.id, it.quantity - it.receivedQty)
  }
  toast.ok('已登记全部到货')
  await load()
}

const progressOf = (o: PurchaseOrder) => {
  const items = itemsMap.value[o.id] ?? []
  const plan = items.reduce((a, i) => a + i.quantity, 0)
  const got = items.reduce((a, i) => a + i.receivedQty, 0)
  return plan > 0 ? n2((got / plan) * 100) : 0
}
</script>

<template>
  <GlassCard padding="lg">
    <div class="mb-3">
      <h3 class="t-display text-[15px] font-semibold text-ink-1">项目采购</h3>
      <p class="mt-0.5 text-[12.5px] text-ink-3">
        共 {{ orders.length }} 张采购单 · 到货后自动回写设备清单到货率
      </p>
    </div>

    <GlassEmpty v-if="loading || !orders.length" text="暂无采购单" hint="可在「采购管理」中按项目新建" />

    <div v-else class="space-y-2.5">
      <div v-for="o in orders" :key="o.id" class="rounded-[18px] bg-nv-1 p-3.5">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="text-[13.5px] font-medium text-ink-1">{{ o.code }} · {{ o.supplierName }}</p>
            <p class="t-num mt-0.5 text-[11.5px] text-ink-4">
              {{ o.orderDate }} · 要求到货 {{ o.expectDate || '—' }} · {{ (itemsMap[o.id] ?? []).length }} 项
            </p>
          </div>
          <div class="flex items-center gap-2">
            <GlassBadge :label="labelOf(PURCHASE_STATUS, o.status)" size="xs" />
            <span class="t-num text-[13.5px] font-semibold text-ink-1">{{ money(o.amount, true) }}</span>
          </div>
        </div>

        <div class="mt-2.5 flex items-center gap-3">
          <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-nv-4">
            <div class="h-full rounded-full bg-teal" :style="{ width: progressOf(o) + '%' }" />
          </div>
          <span class="t-num text-[11.5px] text-ink-3">到货 {{ progressOf(o) }}%</span>
          <GlassButton v-if="o.status === 'pending'" size="sm" variant="secondary" @click="approve(o)">批准</GlassButton>
          <GlassButton v-if="progressOf(o) < 100" size="sm" variant="ghost" @click="receiveAll(o)">
            <Truck class="h-3.5 w-3.5" />全部到货
          </GlassButton>
        </div>

        <ul v-if="(itemsMap[o.id] ?? []).length" class="mt-2.5 space-y-1">
          <li v-for="it in itemsMap[o.id]" :key="it.id" class="flex items-center justify-between text-[12px] text-ink-2">
            <span class="truncate">{{ it.name }} <span class="text-ink-4">{{ it.spec || '' }}</span></span>
            <span class="t-num shrink-0">{{ it.receivedQty }}/{{ it.quantity }}{{ it.unit }}</span>
          </li>
        </ul>
      </div>
    </div>
  </GlassCard>
</template>
