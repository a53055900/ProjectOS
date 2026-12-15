<script setup lang="ts">
/** 项目材料：领用流水 + 金额汇总 */
import { computed, onMounted, ref } from 'vue'
import { useToast } from '@/composables/useToast'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import { materialService } from '@/services/materialService'
import { STOCK_TX_TYPE, labelOf } from '@/constants'
import { money } from '@/utils'
import type { Material, Project, StockTransaction } from '@/models'
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Package, UserCheck } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()

const usage = ref<(StockTransaction & { material?: Material })[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const toast = useToast()

onMounted(async () => {
  try {
    usage.value = await materialService.projectUsage(props.projectId)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
})

const totalAmount = computed(() => usage.value.reduce((a, t) => a + t.quantity * t.unitPrice, 0))
const TYPE_TONE = { in: 'ok', out: 'warn', issue: 'violet', return: 'accent', transfer: 'violet' } as const
const TYPE_ICON = { in: ArrowDownToLine, out: ArrowUpFromLine, issue: UserCheck, return: ArrowDownToLine, transfer: ArrowLeftRight } as const
</script>

<template>
  <div class="grid gap-3 lg:grid-cols-[1fr_300px]">
    <GlassCard padding="lg">
      <template #header>
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">材料领用</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">{{ usage.length }} 条出入库记录</p>
        </div>
      </template>

      <GlassSkeleton v-if="loading" :lines="5" />
      <GlassEmpty v-else-if="!usage.length" text="暂无材料领用记录" hint="可在物资管理中办理出库" />

      <ul v-else class="space-y-2">
        <li
          v-for="t in usage"
          :key="t.id"
          class="flex items-center gap-3 rounded-[16px] bg-nv-1 px-3.5 py-3"
        >
          <span
            class="grid h-9 w-9 shrink-0 place-items-center rounded-[13px]"
            :style="{
              background: (STOCK_TX_TYPE.find((s) => s.value === t.type)?.color ?? '#8E8E93') + '1F',
            }"
          >
            <component
              :is="TYPE_ICON[t.type]"
              class="h-4 w-4"
              :style="{ color: STOCK_TX_TYPE.find((s) => s.value === t.type)?.color }"
              :stroke-width="1.9"
            />
          </span>
          <div class="min-w-0 flex-1">
            <p class="truncate text-[13px] text-ink-1">{{ t.material?.name ?? '未知材料' }}</p>
            <p class="t-num truncate text-[12px] text-ink-4">
              {{ t.date }} · {{ t.operator }} · {{ t.remark }}
            </p>
          </div>
          <div class="shrink-0 text-right">
            <p class="t-num text-[13px] text-ink-1">
              {{ t.quantity }}{{ t.material?.unit ?? '' }}
            </p>
            <p class="t-num text-[12px] text-ink-4">{{ money(t.quantity * t.unitPrice) }}</p>
          </div>
          <GlassBadge :label="labelOf(STOCK_TX_TYPE, t.type)" :tone="TYPE_TONE[t.type]" size="xs" />
        </li>
      </ul>
    </GlassCard>

    <GlassCard title="材料成本" padding="lg">
      <div class="space-y-3.5">
        <div>
          <p class="flex items-center gap-1.5 text-[12px] text-ink-3"><Package class="h-3.5 w-3.5" />累计领用金额</p>
          <p class="t-num mt-1 text-[24px] font-semibold text-ink-1">{{ money(totalAmount) }}</p>
        </div>
        <div class="hairline-t pt-3">
          <p class="mb-2 text-[12px] text-ink-3">领用最多的材料</p>
          <ul class="space-y-2">
            <li v-for="t in usage.slice(0, 5)" :key="'top-' + t.id" class="flex items-center justify-between gap-2">
              <span class="truncate text-[12px] text-ink-2">{{ t.material?.name }}</span>
              <span class="t-num shrink-0 text-[12px] text-ink-1">{{ t.quantity }}{{ t.material?.unit }}</span>
            </li>
          </ul>
        </div>
      </div>
    </GlassCard>
  </div>
</template>
