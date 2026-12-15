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
import { inventoryService, type BalanceRow, type MoveMode } from '@/services/inventoryService'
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
const modal = ref<{ open: boolean; mode: MoveMode }>({ open: false, mode: 'transfer' })

const amount = computed(() => rows.value.reduce((a, r) => a + r.amount, 0))
// 净成本 = 领用 − 退库：退库那块材料并没有真正消耗掉，不能算在项目成本里
const netCost = computed(() => usage.value.reduce((a, u) => a + u.amount, 0))

async function reload() {
  busy.value = true
  try {
    rows.value = await inventoryService.projectBalances(props.projectId)
    usage.value = await inventoryService.projectUsage(props.projectId)
  } finally {
    busy.value = false
  }
}
onMounted(reload)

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
            <GlassButton size="sm" variant="secondary" @click="modal = { open: true, mode: 'transfer' }">调拨进来</GlassButton>
            <GlassButton size="sm" variant="secondary" @click="modal = { open: true, mode: 'issue' }">领用消耗</GlassButton>
            <GlassButton size="sm" variant="ghost" @click="modal = { open: true, mode: 'return' }">退回大库</GlassButton>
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

    <StockMoveModal :open="modal.open" :mode="modal.mode" :project-id="projectId" @close="modal.open = false" @saved="reload" />
  </div>
</template>