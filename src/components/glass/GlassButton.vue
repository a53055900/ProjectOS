<script setup lang="ts">
/** 玻璃按钮：primary / secondary / ghost / danger，支持图标与加载态 */
withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'plain'
    /** 语义色调：与 GlassBadge 同套色板，设置后优先级高于 variant（实心语义按钮） */
    tone?: 'accent' | 'ok' | 'risk' | 'warn'
    size?: 'xs' | 'sm' | 'md' | 'lg'
    iconOnly?: boolean
    disabled?: boolean
    loading?: boolean
    block?: boolean
    radius?: 'pill' | 'md' | 'lg'
    /** 原生 tooltip，常用于禁用/条件按钮的说明 */
    title?: string
  }>(),
  { variant: 'secondary', size: 'md', radius: 'md' },
)

const VARIANT = {
  primary:
    'bg-[var(--color-accent-solid)] text-white border-transparent shadow-[0_1px_2px_rgba(0,0,0,0.10)] hover:brightness-110',
  secondary: 'glass text-ink-1 hover:border-glass-line-2',
  ghost: 'bg-nv-2 text-ink-2 border border-transparent hover:bg-nv-4 hover:text-ink-1',
  danger: 'bg-risk text-white border-transparent shadow-[0_1px_2px_rgba(0,0,0,0.10)] hover:brightness-105',
  plain: 'text-accent hover:bg-accent/10',
} as const

/** 语义实心按钮样式（与 GlassBadge 色板一致） */
const TONE = {
  accent: 'bg-[var(--color-accent-solid)] text-white border-transparent shadow-[0_1px_2px_rgba(0,0,0,0.10)] hover:brightness-110',
  ok: 'bg-ok text-white border-transparent shadow-[0_1px_2px_rgba(0,0,0,0.10)] hover:brightness-105',
  risk: 'bg-risk text-white border-transparent shadow-[0_1px_2px_rgba(0,0,0,0.10)] hover:brightness-105',
  warn: 'bg-warn text-white border-transparent shadow-[0_1px_2px_rgba(0,0,0,0.10)] hover:brightness-105',
} as const

const SIZE = {
  xs: 'h-7 text-[12px] gap-1 px-2.5',
  sm: 'h-8.5 text-[13px] gap-1.5 px-3',
  md: 'h-10 text-[13px] gap-2 px-4',
  lg: 'h-12 text-[15px] gap-2 px-5',
} as const

const ICON_SIZE = { xs: 'h-9 w-9', sm: 'h-8.5 w-8.5', md: 'h-10 w-10', lg: 'h-12 w-12' } as const

const RADIUS = { pill: 'rounded-full', md: 'rounded-[12px]', lg: 'rounded-[16px]' } as const
</script>

<template>
  <button
    type="button"
    :disabled="disabled || loading"
    :aria-busy="loading ? 'true' : undefined"
    :title="title"
    :data-solid="tone ? '1' : (variant === 'primary' || variant === 'danger' ? '1' : '0')"
    class="lg-btn focus-ring touch-target inline-flex select-none items-center justify-center whitespace-nowrap border font-medium disabled:pointer-events-none disabled:opacity-40"
    :class="[
      tone ? TONE[tone] : VARIANT[variant],
      iconOnly ? ICON_SIZE[size] : SIZE[size],
      RADIUS[radius],
      block && 'w-full',
      tone ? '' : (variant === 'secondary' || variant === 'ghost' ? 'border-glass-line' : ''),
    ]"
  >
    <svg
      v-if="loading"
      class="h-3.5 w-3.5 animate-spin"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.4"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-6.22-8.56" />
    </svg>
    <slot v-else name="icon" />
    <slot v-if="!iconOnly" />
  </button>
</template>
