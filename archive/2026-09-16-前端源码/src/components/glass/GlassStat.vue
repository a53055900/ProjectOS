<script setup lang="ts">
/** 数据卡片：大数字 + 小标题 + 趋势/提示，工作台核心视觉元素 */
import GlassCard from './GlassCard.vue'

withDefaults(
  defineProps<{
    label: string
    value: string | number
    unit?: string
    hint?: string
    trend?: number
    tone?: 'accent' | 'ok' | 'warn' | 'risk' | 'violet' | 'teal' | 'idle'
    /** 迷你趋势数据 */
    spark?: number[]
    dense?: boolean
  }>(),
  { tone: 'accent' },
)

const TONE = {
  accent: '#0A84FF',
  ok: '#30D158',
  warn: '#FF9F0A',
  risk: '#FF453A',
  violet: '#BF5AF2',
  teal: '#40C8E0',
  idle: '#8E8E93',
} as const

function sparkPath(points: number[]) {
  if (!points.length) return ''
  const max = Math.max(...points, 1)
  const min = Math.min(...points, 0)
  const span = max - min || 1
  return points
    .map((p, i) => {
      const x = (i / Math.max(1, points.length - 1)) * 100
      const y = 28 - ((p - min) / span) * 26
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}
</script>

<template>
  <GlassCard :padding="dense ? 'sm' : 'md'" hover class="group">
    <div class="flex items-start justify-between gap-3">
      <span class="text-[12.5px] font-medium text-ink-3">{{ label }}</span>
      <span
        v-if="trend !== undefined"
        class="t-num shrink-0 rounded-full px-1.5 py-0.5 text-[10.5px] font-medium"
        :style="{
          color: trend >= 0 ? '#5EE08A' : '#FF7A72',
          background: trend >= 0 ? 'rgba(48,209,88,0.14)' : 'rgba(255,69,58,0.14)',
        }"
      >
        {{ trend >= 0 ? '+' : '' }}{{ trend }}%
      </span>
    </div>

    <div class="mt-2.5 flex items-end gap-1.5">
      <span class="t-num t-display font-semibold text-ink-1" :class="dense ? 'text-[26px]' : 'text-[34px] leading-none'">
        {{ value }}
      </span>
      <span v-if="unit" class="pb-1 text-[12.5px] text-ink-3">{{ unit }}</span>
    </div>

    <div class="mt-2 flex items-end justify-between gap-3">
      <p class="truncate text-[11.5px] text-ink-4">{{ hint ?? '—' }}</p>
      <svg
        v-if="spark && spark.length"
        class="h-7 w-20 shrink-0 overflow-visible"
        viewBox="0 0 100 28"
        preserveAspectRatio="none"
      >
        <path
          :d="sparkPath(spark)"
          fill="none"
          :stroke="TONE[tone]"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          :style="{ filter: `drop-shadow(0 0 4px ${TONE[tone]}80)` }"
        />
      </svg>
    </div>

    <div
      class="pointer-events-none absolute inset-x-0 -bottom-16 h-28 opacity-70 blur-2xl transition-opacity duration-300 group-hover:opacity-100"
      :style="{ background: `radial-gradient(closest-side, ${TONE[tone]}2E, transparent)` }"
    />
  </GlassCard>
</template>
