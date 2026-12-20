<script setup lang="ts">
/**
 * 项目仓（虚拟仓）：项目现场还没用掉的料挂在这里。
 * 完工前必须清零，否则归档会被拦下来——这是"项目库余额应为 0"的落地位置。
 */
import { computed, onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import StockMoveModal from '@/components/stock/StockMoveModal.vue'
import {
  inventoryService,
  type BalanceRow,
  type MaterialRequestRow,
  type MoveMode,
} from '@/services/inventoryService'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { money } from '@/utils'
import type { Project } from '@/models'

const props = defineProps<{ projectId: string; project: Project }>()
const app = useAppStore()
const toast = useToast()

const rows = ref<BalanceRow[]>([])
const usage = ref<Awaited<ReturnType<typeof inventoryService.projectUsage>>>([])
const busy = ref(false)
const requests = ref<MaterialRequestRow[]>([])
const quarantine = ref<Awaited<ReturnType<typeof inventoryService.quarantineBalances>>>([])
const modal = ref<{
  open: boolean
  mode: MoveMode
  requestId: string
  materialId: string
  maxQty: number
}>({ open: false, mode: 'transfer', requestId: '', materialId: '', maxQty: 0 })

const amount = computed(() => rows.value.reduce((a, r) => a + r.amount, 0))
// 净成本 = 领用 − 退库：退库那块材料并没有真正消耗掉，不能算在项目成本里
const netCost = computed(() => usage.value.reduce((a, u) => a + u.amount, 0))

async function reload() {
  busy.value = true
  try {
    rows.value = await inventoryService.projectBalances(props.projectId)
    usage.value = await inventoryService.projectUsage(props.projectId)
    requests.value = await inventoryService.materialRequests(props.projectId)
    quarantine.value = (await inventoryService.quarantineBalances()).filter((q) =>
      usage.value.some((u) => u.name === q.name),
    )
  } finally {
    busy.value = false
  }
}
onMounted(reload)

function openModal(mode: MoveMode) {
  modal.value = { open: true, mode, requestId: '', materialId: '', maxQty: 0 }
}

function openDispatch(row: MaterialRequestRow) {
  modal.value = {
    open: true,
    mode: 'issue',
    requestId: row.doc.id,
    materialId: row.doc.lines[0]?.materialId ?? '',
    maxQty: row.remaining,
  }
}

const pending = computed(() => requests.value.filter((r) => r.status === 'pending' || r.status === 'partial'))

async function liquidate() {
  busy.value = true
  try {
    const r = await inventoryService.liquidate(props.projectId, {
      mode: 'return',
      operator: app.settings.operatorName || '清算',
      remark: `${props.project.name} 完工清算 · 余料退回大库`,
    })
    toast.ok(r.rows.length ? `已退回 ${r.rows.length} 种余料，项目仓归零` : '项目仓已经是 0')
    await reload()
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : '清算失败')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="space-y-3">
    <GlassCard padding="lg">
      <template #header>
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 class="text-[14px] font-semibold text-ink-1">项目仓余额</h3>
            <p class="mt-0.5 text-[12px] text-ink-4">调拨进来但还没领用的料挂在这里；完工前必须退库或报损清零</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <GlassButton size="sm" variant="secondary" @click="openModal('request')">材料申请</GlassButton>
            <GlassButton size="sm" variant="secondary" @click="openModal('transfer')">调拨进来</GlassButton>
            <GlassButton size="sm" variant="secondary" @click="openModal('issue')">领用消耗</GlassButton>
            <GlassButton size="sm" variant="ghost" @click="openModal('return')">退回大库</GlassButton>
            <GlassButton size="sm" variant="primary" :loading="busy" @click="liquidate">完工清算（全部退库）</GlassButton>
          </div>
        </div>
      </template>

      <div class="mb-3 flex flex-wrap items-center gap-2">
        <GlassBadge :label="`项目仓 ${rows.length} 种 · ${money(amount)}`" :tone="rows.length ? 'warn' : 'ok'" size="xs" />
        <GlassBadge :label="`材料净成本 ${money(netCost)}`" tone="accent" size="xs" />
        <span v-if="rows.length" class="text-[12px] text-warn">⚠ 还有余料未清，归档会被拦下</span>
        <span v-else class="text-[12px] text-ok">✓ 项目仓已归零，可以归档</span>
      </div>

      <GlassEmpty v-if="!rows.length" text="项目仓是空的（说明货要么没调进来，要么已经领用/退库清零）" />
      <div v-else class="overflow-x-auto">
        <table class="w-full text-[13px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="py-2 pr-3 font-medium">物料</th>
              <th class="py-2 pr-3 font-medium">规格</th>
              <th class="py-2 pr-3 text-right font-medium">余量</th>
              <th class="py-2 pr-3 text-right font-medium">均价</th>
              <th class="py-2 text-right font-medium">金额</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in rows" :key="r.materialId" class="border-b border-glass-line/60">
              <td class="py-2 pr-3 text-ink-1">{{ r.name }}</td>
              <td class="py-2 pr-3 text-ink-3">{{ r.spec || '—' }}</td>
              <td class="t-num py-2 pr-3 text-right text-ink-1">{{ r.qty }} {{ r.unit }}</td>
              <td class="t-num py-2 pr-3 text-right text-ink-3">{{ money(r.avgCost) }}</td>
              <td class="t-num py-2 text-right text-ink-1">{{ money(r.amount) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </GlassCard>

    <GlassCard padding="lg">
      <template #header>
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 class="text-[14px] font-semibold text-ink-1">材料申请与实发</h3>
            <p class="mt-0.5 text-[12px] text-ink-4">申请不动库存；仓库实发才让大库减少、项目仓增加，未发部分继续待处理</p>
          </div>
          <GlassButton size="sm" variant="secondary" @click="openModal('request')">新建申请</GlassButton>
        </div>
      </template>
      <GlassEmpty v-if="!requests.length" text="这个项目还没有材料申请" />
      <div v-else class="overflow-x-auto">
        <table class="w-full text-[13px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="py-2 pr-3 font-medium">申请单</th>
              <th class="py-2 pr-3 font-medium">物料</th>
              <th class="py-2 pr-3 text-right font-medium">申请</th>
              <th class="py-2 pr-3 text-right font-medium">已发</th>
              <th class="py-2 pr-3 text-right font-medium">待发</th>
              <th class="py-2 font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in requests" :key="r.doc.id" class="border-b border-glass-line/60">
              <td class="t-num py-2 pr-3 text-ink-1">{{ r.doc.code }}</td>
              <td class="py-2 pr-3 text-ink-2">
                {{ r.doc.lines.map((l) => `${l.materialName} ${l.quantity}${l.unit ?? ''}`).join('、') }}
              </td>
              <td class="t-num py-2 pr-3 text-right">{{ r.applied }}</td>
              <td class="t-num py-2 pr-3 text-right">{{ r.issued }}</td>
              <td class="t-num py-2 pr-3 text-right" :class="r.remaining ? 'text-warn' : 'text-ink-4'">{{ r.remaining }}</td>
              <td class="py-2">
                <GlassButton
                  v-if="r.status === 'pending' || r.status === 'partial'"
                  size="xs"
                  variant="secondary"
                  @click="openDispatch(r)"
                >
                  实发
                </GlassButton>
                <span v-else class="text-[12px] text-ink-4">{{ r.status === 'done' ? '已发完' : '已作废' }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="pending.length" class="mt-2 text-[12px] text-warn">有 {{ pending.length }} 张申请还没发完，仓库处理后会出现在这里</p>
    </GlassCard>

    <GlassCard v-if="quarantine.length" padding="lg">
      <h3 class="text-[14px] font-semibold text-ink-1">本项目退库的异常物料</h3>
      <p class="mt-0.5 text-[12px] text-ink-4">待维修 / 已损坏的货已离开项目仓，但在公司账上仍不是可用库存</p>
      <ul class="mt-2 space-y-1">
        <li v-for="q in quarantine" :key="q.warehouse + q.materialId" class="flex items-center justify-between text-[12px]">
          <span class="text-ink-2">{{ q.warehouseName }} · {{ q.name }}</span>
          <span class="t-num text-ink-3">{{ q.qty }} {{ q.unit }} · {{ money(q.amount) }}</span>
        </li>
      </ul>
    </GlassCard>

    <GlassCard padding="lg">
      <template #header>
        <div>
          <h3 class="text-[14px] font-semibold text-ink-1">项目用料台账</h3>
          <p class="mt-0.5 text-[12px] text-ink-4">调拨不计成本、领用才结转、退库冲减；净额 = 项目材料成本</p>
        </div>
      </template>
      <GlassEmpty v-if="!usage.length" text="还没有调拨/领用记录" />
      <div v-else class="overflow-x-auto">
        <table class="w-full text-[13px]">
          <thead>
            <tr class="border-b border-glass-line text-left text-[12px] text-ink-3">
              <th class="py-2 pr-3 font-medium">日期</th>
              <th class="py-2 pr-3 font-medium">单号</th>
              <th class="py-2 pr-3 font-medium">物料</th>
              <th class="py-2 pr-3 font-medium">动作</th>
              <th class="py-2 pr-3 text-right font-medium">数量</th>
              <th class="py-2 text-right font-medium">金额</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(u, i) in usage" :key="i" class="border-b border-glass-line/60">
              <td class="t-num py-2 pr-3 text-ink-3">{{ u.date }}</td>
              <td class="t-num py-2 pr-3 text-ink-3">{{ u.docCode || '—' }}</td>
              <td class="py-2 pr-3 text-ink-1">{{ u.name }}</td>
              <td class="py-2 pr-3">
                <GlassBadge :label="u.type" :tone="u.type === '领用' ? 'violet' : u.type === '退库' ? 'accent' : 'ok'" size="xs" />
              </td>
              <td class="t-num py-2 pr-3 text-right">{{ u.qty }}</td>
              <td class="t-num py-2 text-right">{{ u.type === '调拨' ? '—' : money(u.amount) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="mt-2 text-right text-[12px] text-ink-3">
        项目材料净成本 <span class="t-num font-semibold text-ink-1">{{ money(netCost) }}</span>
      </p>
    </GlassCard>

    <StockMoveModal
      :open="modal.open"
      :mode="modal.mode"
      :project-id="projectId"
      :request-id="modal.requestId"
      :preset-material-id="modal.materialId"
      :max-qty="modal.maxQty"
      @close="modal.open = false"
      @saved="reload"
    />
  </div>
</template>