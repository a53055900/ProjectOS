<script setup lang="ts">
/** 进度条：细线 + 发光，支持不同语义色与尺寸 */
import { computed, onMounted, ref } from 'vue'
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
/** 首帧先按 0 渲染、挂载后一帧再给目标值，让进度条「长出来」而不是直接出现在终点。
 *  之后 value 变化仍走 CSS transition（700ms ease-out），不额外引 JS 动画。 */
const grown = ref(false)
onMounted(() => requestAnimationFrame(() => (grown.value = true)))
const pct = computed(() => clamp(props.value))
const barPct = computed(() => (grown.value ? pct.value : 0))
const barColor = computed(() => props.color ?? TONE[props.tone])
/** 百分比文字用语义前景色：进度条可以是亮色图形，文字必须满足正文对比度 */
const valueColor = computed(() =>
  props.color
    ? `color-mix(in oklab, ${props.color} calc(100% - var(--badge-mix-pct)), var(--badge-mix) var(--badge-mix-pct))`
    : `var(--badge-${props.tone}-fg)`,
)
</script>

<template>
  <div class="w-full">
    <div v-if="label || showValue" class="mb-1.5 flex items-baseline justify-between gap-2">
      <span v-if="label" class="text-[12px] text-ink-3">{{ label }}</span>
      <span v-if="showValue" class="t-num text-[12px] font-medium" :style="{ color: valueColor }">
        {{ Math.round(pct) }}%
      </span>
    </div>
    <div class="relative w-full overflow-hidden rounded-full bg-nv-4" :class="H[size]">
      <div
        class="glow-bar h-full rounded-full transition-[width] duration-700 ease-out"
        :style="{
          width: barPct + '%',
          background: `linear-gradient(90deg, ${barColor}99, ${barColor})`,
          boxShadow: `0 0 10px ${barColor}80`,
        }"
      />
    </div>
  </div>
</template>
