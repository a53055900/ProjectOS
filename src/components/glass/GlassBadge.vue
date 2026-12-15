<script setup lang="ts">
/** 状态 Pill：语义色调驱动，统一用于状态 / 优先级 / 分类标记 */
withDefaults(
  defineProps<{
    label: string
    tone?: 'accent' | 'ok' | 'warn' | 'risk' | 'idle' | 'violet' | 'teal' | 'pink' | 'indigo'
    color?: string
    dot?: boolean
    size?: 'xs' | 'sm' | 'md'
  }>(),
  { tone: 'idle', dot: true, size: 'sm' },
)

const TONE_BG = {
  accent: 'rgba(10,132,255,0.16)',
  ok: 'rgba(48,209,88,0.16)',
  warn: 'rgba(255,159,10,0.16)',
  risk: 'rgba(255,69,58,0.16)',
  idle: 'rgba(142,142,147,0.16)',
  violet: 'rgba(191,90,242,0.16)',
  teal: 'rgba(64,200,224,0.16)',
  pink: 'rgba(255,55,95,0.16)',
  indigo: 'rgba(94,92,230,0.16)',
} as const

const TONE_FG = {
  accent: '#4DA3FF',
  ok: '#5EE08A',
  warn: '#FFB340',
  risk: '#FF7A72',
  idle: '#AEAEB2',
  violet: '#D08CFF',
  teal: '#69D9EE',
  pink: '#FF6B87',
  indigo: '#8E8CFF',
} as const

const SIZE = {
  xs: 'h-5 px-2 text-[10.5px]',
  sm: 'h-6 px-2.5 text-[11.5px]',
  md: 'h-7 px-3 text-[12.5px]',
} as const
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center gap-1.5 rounded-full font-medium whitespace-nowrap"
    :class="SIZE[size]"
    :style="{ background: color ? color + '26' : TONE_BG[tone], color: color ?? TONE_FG[tone] }"
  >
    <span
      v-if="dot"
      class="h-1.5 w-1.5 rounded-full"
      :style="{ background: color ?? TONE_FG[tone], boxShadow: `0 0 6px ${color ?? TONE_FG[tone]}` }"
    />
    {{ label }}
  </span>
</template>
