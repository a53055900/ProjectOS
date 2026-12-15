<script setup lang="ts">
/** 进度条：细线 + 发光，支持不同语义色与尺寸 */
import { computed } from 'vue'
import { clamp } from '@/utils'

const props = withDefaults(
  defineProps<{
    value: number
    color?: string
    size?: 'thin' | 'md' | 'lg'
    showValue?: boolean
    label?: string
    tone?: 'accent' | 'ok' | 'warn' | 'risk' | 'violet' | 'teal' | 'pink' | 'indigo' | 'idle'
  }>(),
  { size: 'md', showValue: false, tone: 'accent' },
)

const TONE = {
  accent: '#0A84FF',
  ok: '#30D158',
  warn: '#FF9F0A',
  risk: '#FF453A',
  violet: '#BF5AF2',
  teal: '#40C8E0',
  pink: '#FF375F',
  indigo: '#5E5CE6',
  idle: '#8E8E93',
} as const

const H = { thin: 'h-1', md: 'h-1.5', lg: 'h-2.5' } as const
const pct = computed(() => clamp(props.value))
const barColor = computed(() => props.color ?? TONE[props.tone])
</script>

<template>
  <div class="w-full">
    <div v-if="label || showValue" class="mb-1.5 flex items-baseline justify-between gap-2">
      <span v-if="label" class="text-[12px] text-ink-3">{{ label }}</span>
      <span v-if="showValue" class="t-num text-[12px] font-medium" :style="{ color: barColor }">
        {{ Math.round(pct) }}%
      </span>
    </div>
    <div class="relative w-full overflow-hidden rounded-full bg-nv-4" :class="H[size]">
      <div
        class="glow-bar h-full rounded-full transition-[width] duration-700 ease-out"
        :style="{
          width: pct + '%',
          background: `linear-gradient(90deg, ${barColor}99, ${barColor})`,
          boxShadow: `0 0 10px ${barColor}80`,
        }"
      />
    </div>
  </div>
</template>
