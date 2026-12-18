<script setup lang="ts">
/** 状态 Pill：语义色调驱动，统一用于状态 / 优先级 / 分类标记
 *  配色来自 CSS 变量（浅色/深色各一套），保证白底与黑底下文字对比度都 ≥4.5:1。
 */
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    label: string
    tone?: 'accent' | 'ok' | 'warn' | 'risk' | 'idle' | 'violet' | 'teal' | 'pink' | 'indigo'
    color?: string
    dot?: boolean
    size?: 'xs' | 'sm' | 'md'
  }>(),
  { tone: 'idle', dot: true, size: 'sm' },
)

const SIZE = {
  xs: 'h-5 px-2 text-[12px]',
  sm: 'h-6 px-2.5 text-[12px]',
  md: 'h-7 px-3 text-[12px]',
} as const

/** 自定义色：按主题向黑/白混合，避免浅色主题下亮色字失读 */
const fg = computed(() =>
  props.color
    ? `color-mix(in oklab, ${props.color} calc(100% - var(--badge-mix-pct)), var(--badge-mix) var(--badge-mix-pct))`
    : `var(--badge-${props.tone}-fg)`,
)
const bg = computed(() =>
  props.color ? `color-mix(in srgb, ${props.color} 14%, transparent)` : `var(--badge-${props.tone}-bg)`,
)
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center gap-1.5 rounded-full font-medium whitespace-nowrap"
    :class="SIZE[size]"
    :style="{ background: bg, color: fg }"
  >
    <span v-if="dot" class="h-1.5 w-1.5 rounded-full" :style="{ background: fg }" />
    {{ label }}
  </span>
</template>