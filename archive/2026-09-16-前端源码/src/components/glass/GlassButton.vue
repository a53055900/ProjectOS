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
    'bg-[linear-gradient(180deg,rgba(10,132,255,0.95),rgba(0,102,204,0.92))] text-white border-white/12 shadow-[0_10px_24px_-10px_rgba(10,132,255,0.7),0_1px_0_0_rgba(255,255,255,0.22)_inset] hover:brightness-110',
  secondary: 'glass text-ink-1 hover:border-glass-line-2',
  ghost: 'bg-nv-2 text-ink-2 border border-transparent hover:bg-nv-4 hover:text-ink-1',
  danger:
    'bg-[linear-gradient(180deg,rgba(255,69,58,0.94),rgba(200,40,32,0.92))] text-white border-white/12 shadow-[0_10px_24px_-12px_rgba(255,69,58,0.7)] hover:brightness-110',
  plain: 'text-accent hover:bg-accent/10',
} as const

/** 语义实心按钮样式（与 GlassBadge 色板一致） */
const TONE = {
  accent:
    'bg-[linear-gradient(180deg,rgba(10,132,255,0.95),rgba(0,102,204,0.92))] text-white border-white/12 shadow-[0_10px_24px_-10px_rgba(10,132,255,0.7),0_1px_0_0_rgba(255,255,255,0.22)_inset] hover:brightness-110',
  ok: 'bg-[linear-gradient(180deg,rgba(48,209,88,0.95),rgba(36,178,72,0.92))] text-white border-white/12 shadow-[0_10px_24px_-10px_rgba(48,209,88,0.7),0_1px_0_0_rgba(255,255,255,0.22)_inset] hover:brightness-110',
  risk: 'bg-[linear-gradient(180deg,rgba(255,69,58,0.94),rgba(200,40,32,0.92))] text-white border-white/12 shadow-[0_10px_24px_-12px_rgba(255,69,58,0.7)] hover:brightness-110',
  warn: 'bg-[linear-gradient(180deg,rgba(255,159,10,0.95),rgba(214,130,0,0.92))] text-white border-white/12 shadow-[0_10px_24px_-10px_rgba(255,159,10,0.7),0_1px_0_0_rgba(255,255,255,0.22)_inset] hover:brightness-110',
} as const

const SIZE = {
  xs: 'h-7 text-[12px] gap-1 px-2.5',
  sm: 'h-8.5 text-[13px] gap-1.5 px-3',
  md: 'h-10 text-[13.5px] gap-2 px-4',
  lg: 'h-12 text-[15px] gap-2 px-5',
} as const

const ICON_SIZE = { xs: 'h-7 w-7', sm: 'h-8.5 w-8.5', md: 'h-10 w-10', lg: 'h-12 w-12' } as const

const RADIUS = { pill: 'rounded-full', md: 'rounded-[14px]', lg: 'rounded-[18px]' } as const
</script>

<template>
  <button
    type="button"
    :disabled="disabled || loading"
    :title="title"
    class="focus-ring inline-flex select-none items-center justify-center whitespace-nowrap border font-medium backdrop-blur-xl transition-all duration-200 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40"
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
    >
      <path d="M21 12a9 9 0 1 1-6.22-8.56" />
    </svg>
    <slot v-else name="icon" />
    <slot v-if="!iconOnly" />
  </button>
</template>
