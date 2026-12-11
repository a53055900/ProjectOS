<script setup lang="ts">
/**
 * 回款提醒卡：已逾期 / 今日到期 / 质保金待收回
 * 数据来自 payments（应收 − 已收），合同里 warrantyMonths 决定质保金阶段。
 */
import { computed } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import { money } from '@/utils'
import type { DashboardData } from '@/services/dashboardService'

const props = defineProps<{
  receivables: DashboardData['receivables']
  projName: (id: string) => string
}>()

const KIND_LABEL: Record<string, string> = {
  advance: '预收款',
  progress: '进度款',
  final: '结算款',
  warranty: '质保金',
  other: '其他',
}

const has = computed(() => props.receivables.overdue > 0 || props.receivables.dueToday > 0 || props.receivables.warranty > 0 || props.receivables.upcoming.length > 0)
const tone = computed(() => (props.receivables.overdue > 0 ? 'risk' : props.receivables.dueToday > 0 ? 'warn' : 'idle'))
</script>

<template>
  <GlassCard padding="md">
    <div class="mb-2 flex items-center justify-between">
      <b class="text-[13px] text-ink-1">回款跟进</b>
      <GlassBadge :label="receivables.overdue > 0 ? '有逾期' : '按计划'" size="xs" :tone="tone" />
    </div>

    <div class="grid grid-cols-3 gap-2 text-center">
      <div class="rounded-[12px] bg-nv-2/60 py-2">
        <div class="text-[11px] text-ink-4">已逾期</div>
        <div class="t-num mt-0.5 text-[13.5px] font-semibold" :class="receivables.overdue > 0 ? 'text-risk' : 'text-ink-1'">
          {{ money(receivables.overdue) }}
        </div>
      </div>
      <div class="rounded-[12px] bg-nv-2/60 py-2">
        <div class="text-[11px] text-ink-4">今日到期</div>
        <div class="t-num mt-0.5 text-[13.5px] font-semibold" :class="receivables.dueToday > 0 ? 'text-warn' : 'text-ink-1'">
          {{ money(receivables.dueToday) }}
        </div>
      </div>
      <div class="rounded-[12px] bg-nv-2/60 py-2">
        <div class="text-[11px] text-ink-4">质保金待收回</div>
        <div class="t-num mt-0.5 text-[13.5px] font-semibold text-ink-1">{{ money(receivables.warranty) }}</div>
      </div>
    </div>

    <div v-if="!has" class="mt-2 rounded-[12px] bg-nv-2/50 px-3 py-2 text-[11.5px] text-ink-4">
      暂无待收款项：合同的回款计划都还没有到期，或已全部收齐。
    </div>

    <div v-if="receivables.upcoming.length" class="mt-2 space-y-1">
      <div v-for="p in receivables.upcoming" :key="p.id" class="flex items-center gap-2 text-[11.5px] text-ink-3">
        <span class="text-ink-4">{{ p.planDate }}</span>
        <span class="truncate">{{ projName(p.projectId) }}</span>
        <span class="text-ink-4">{{ KIND_LABEL[p.kind] ?? p.kind }}</span>
        <span class="t-num ml-auto text-ink-1">{{ money(p.amount - p.received) }}</span>
      </div>
    </div>
  </GlassCard>
</template>