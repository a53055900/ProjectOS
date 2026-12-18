<script setup lang="ts">
/** 玻璃卡片：系统中所有信息容器的基础表面 */
withDefaults(
  defineProps<{
    title?: string
    subtitle?: string
    /** 圆角档位 xs/sm/md/lg/xl/2xl */
    radius?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'
    padding?: 'none' | 'sm' | 'md' | 'lg'
    hover?: boolean
    press?: boolean
    /** 强调光晕（用于核心卡片） */
    glow?: 'none' | 'accent' | 'violet' | 'teal' | 'risk'
    /**
     * 表面材质：glass 液态玻璃（只留给一屏的主角），solid 实底细边（默认给信息卡）。
     * 一屏铺满玻璃 = 每块都在抢注意力，等于没有主角。
     */
    variant?: 'glass' | 'solid'
    renderAs?: 'div' | 'section' | 'article' | 'li'
  }>(),
  { radius: 'xl', padding: 'md', hover: false, press: false, glow: 'none', variant: 'glass', renderAs: 'div' },
)

const PAD = {
  none: '',
  sm: 'p-3.5',
  md: 'p-5',
  lg: 'p-6 sm:p-7',
} as const

const RADIUS = {
  xs: 'rounded-[10px]',
  sm: 'rounded-[14px]',
  md: 'rounded-[18px]',
  lg: 'rounded-[22px]',
  xl: 'rounded-[26px]',
  '2xl': 'rounded-[32px]',
} as const

const GLOW = {
  none: '',
  accent: 'before:absolute before:inset-[-30%] before:bg-[radial-gradient(closest-side,rgba(10,132,255,0.20),transparent)] before:blur-2xl before:pointer-events-none before:-z-10',
  violet: 'before:absolute before:inset-[-30%] before:bg-[radial-gradient(closest-side,rgba(191,90,242,0.18),transparent)] before:blur-2xl before:pointer-events-none before:-z-10',
  teal: 'before:absolute before:inset-[-30%] before:bg-[radial-gradient(closest-side,rgba(64,200,224,0.16),transparent)] before:blur-2xl before:pointer-events-none before:-z-10',
  risk: 'before:absolute before:inset-[-30%] before:bg-[radial-gradient(closest-side,rgba(255,69,58,0.16),transparent)] before:blur-2xl before:pointer-events-none before:-z-10',
} as const
</script>

<template>
  <component
    :is="renderAs"
    class="relative overflow-hidden"
    :class="[variant === 'solid' ? 'surface' : 'glass', RADIUS[radius], PAD[padding], hover && 'glass-hover', press && 'glass-press', GLOW[glow]]"
  >
    <header v-if="title || $slots.header || $slots.action" class="mb-4 flex items-start justify-between gap-3">
      <div class="min-w-0">
        <slot name="header">
          <h3 v-if="title" class="t-display truncate text-[15px] font-semibold text-ink-1">{{ title }}</h3>
          <p v-if="subtitle" class="mt-0.5 truncate text-[12.5px] text-ink-3">{{ subtitle }}</p>
        </slot>
      </div>
      <div v-if="$slots.action" class="shrink-0"><slot name="action" /></div>
    </header>
    <slot />
  </component>
</template>
