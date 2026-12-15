<script setup lang="ts">
/** 采购管理：申请 → 审批 → 到货 → 回写 BOM 到货率 + 多维筛选 + Excel 导出 */
import { computed, onMounted, ref } from 'vue'
import { apiPost } from '@/data/remote'
import {usePermission} from '@/composables/usePermission'
import PointDelivery from '@/components/PointDelivery.vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import PurchaseOrderSheet from '@/components/purchase/PurchaseOrderSheet.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import { purchaseService } from '@/services/purchaseService'
import { materialService } from '@/services/materialService'
import { useLookups } from '@/composables/useLookups'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { useReportFilter } from '@/composables/useReportFilter'
import { PURCHASE_STATUS, labelOf } from '@/constants'
import { money, n2, TODAY } from '@/utils'
import type { Material, PurchaseOrder, PurchaseOrderItem } from '@/models'
import { Download, Plus, RotateCcw, Search, Truck } from '@lucide/vue'
import { cmpText } from '@/utils/sort'

const { projName, projOptions } = useLookups()
const app = useAppStore()
const toast = useToast()

const orders = ref<PurchaseOrder[]>([])
const materials = ref<Material[]>([])
const itemsMap = ref<Record<string, PurchaseOrderItem[]>>({})
const loading = ref(true)
const sel = ref<string>('')
const open = ref(false)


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
  open.value = true
}

async function approve(o: PurchaseOrder, action='approve') {
  if(o.pointSource){
    try{
      await apiPost('/orders/decision',{projectId:o.projectId,id:o.id,action})
      toast.ok(action==='approve'?'采购已批准':'采购已驳回')
      await load()
    }catch(e){toast.warn(e instanceof Error?e.message:'采购审批失败，请刷新核对')}
    return
  }
  await purchaseService.update(o.id, { status: 'approved', approvedAt: TODAY() })
  toast.ok('已批准')
  await load()
}

const {canEdit}=usePermission()
const receiving = ref(false)
async function receiveAll(o: PurchaseOrder) {
  if(receiving.value) return
  receiving.value = true
  try {
    const pending=(itemsMap.value[o.id]??[]).map(it=>({...it,quantity:it.quantity-it.receivedQty})).filter(it=>it.quantity>0)
    const lines=[]
    for(const row of pending){
      if(['台','套'].includes(row.unit)){
        const input=window.prompt(`${row.name} · ${row.quantity}${row.unit}，请输入厂家 SN，以空格或逗号分隔。暂未取得可留空。`,'')
        if(input===null)return
        lines.push({...row, serials:input.trim()?input.trim().split(/[\s,，、;；]+/):undefined})
      }else lines.push(row)
    }
    await purchaseService.receiveLines(o.id,lines)
    toast.ok('到货已登记，入库单已生成')
    await load()
  }catch(e){toast.warn(e instanceof Error?e.message:'入库失败，请核对采购明细')}
  finally{receiving.value=false}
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

</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="采购管理" :subtitle="`采购单 · 到货登记 · 供应商统计 · 当前筛选 ${shown.length} 张`">
      <template #actions>
        <PointDelivery step="purchase" @saved="load" />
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
          type="date" accessible-name="采购日期从"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('orderDate', [String(v ?? ''), report.getDateRange('orderDate')[1]])"
        />
        <span class="text-[12px] text-ink-4">至</span>
        <GlassInput
          :model-value="report.getDateRange('orderDate')[1]"
          type="date" accessible-name="采购日期至"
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
                  <GlassButton v-if="canEdit('purchase') && o.pointSource && o.status === 'pending'" size="sm" variant="ghost" @click="approve(o,'reject')">驳回</GlassButton>
                  <GlassButton v-if="canEdit('purchase') && o.status === 'pending'" size="sm" variant="ghost" @click="approve(o)">批准</GlassButton>
                  <GlassButton v-if="canEdit('purchase')&&canEdit('material')&&progressOf(o) < 100 && !['draft','pending','canceled'].includes(o.status)" size="sm" variant="ghost" @click="receiveAll(o)"><Truck class="h-3.5 w-3.5" />到货入库</GlassButton>
                  <button v-if="canEdit('purchase')&&!o.pointSource&&progressOf(o)===0" title="删除采购单" class="rounded-full p-1.5 text-ink-3 hover:bg-risk/10 hover:text-risk" @click="remove(o)">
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

    <PurchaseOrderSheet :open="open" :default-project-id="sel || ''" @close="open = false" @saved="load" />
  </div>
</template>
