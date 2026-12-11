<script setup lang="ts">
/** 页面标题区：大标题 + 副标题 + 右侧操作
 *  动效：页面顶部吸顶，随滚动距离连续缩小字号并渐显毛玻璃；滚到底部收起为准导航条高度。
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'

defineProps<{ title: string; subtitle?: string }>()

const root = ref<HTMLElement | null>(null)
const scrollEl = ref<HTMLElement | null>(null)
const progress = ref(0)

function onScroll() {
  const el = scrollEl.value
  if (!el) return
  progress.value = Math.min(1, Math.max(0, el.scrollTop / 64))
}

onMounted(() => {
  let p = root.value?.parentElement ?? null
  while (p) {
    const cs = getComputedStyle(p)
    if (/(auto|scroll)/.test(cs.overflowY)) break
    p = p.parentElement
  }
  scrollEl.value = p
  p?.addEventListener('scroll', onScroll, { passive: true })
  onScroll()
})
onUnmounted(() => scrollEl.value?.removeEventListener('scroll', onScroll))

/** 28px → 18px 连续变化 */
const titleSize = computed(() => (window.innerWidth < 640 ? 28 : 34) - 11 * progress.value)
const padTop = computed(() => 14 - 6 * progress.value)
</script>

<template>
  <div
    ref="root"
    class="ph-sticky -mx-3 mb-3 flex flex-wrap items-end justify-between gap-2.5 px-3 sm:-mx-1 sm:mb-4 sm:gap-4 sm:px-2"
    :style="{
      paddingTop: padTop + 'px',
      paddingBottom: 10 - 4 * progress + 'px',
      marginBottom: progress > 0.35 ? (10 - 4 * progress) + 'px' : undefined,
      backgroundColor: `color-mix(in srgb, var(--lg-ph-bg, rgba(250,250,252,0.72)) ${Math.round(progress * 100)}%, transparent)`,
      backdropFilter: progress > 0.02 ? `blur(${(progress * 26).toFixed(1)}px) saturate(190%)` : 'none',
      WebkitBackdropFilter: progress > 0.02 ? `blur(${(progress * 26).toFixed(1)}px) saturate(190%)` : 'none',
      boxShadow: progress > 0.55 ? 'inset 0 1px 0 rgba(255,255,255,0.5), 0 16px 30px -28px rgba(0,0,0,0.5)' : 'none',
      borderBottom: progress > 0.35 ? '0.5px solid var(--color-glass-line)' : '0.5px solid transparent',
      borderRadius: progress > 0.02 ? '0' : '14px',
      zIndex: 12,
    }"
  >
    <div class="min-w-0">
      <h1
        class="ph-title t-display font-bold leading-tight text-ink-1"
        :style="{ fontSize: titleSize + 'px', letterSpacing: `${-0.8 - 0.3 * progress}px` }"
      >
        {{ title }}
      </h1>
      <p
        v-if="subtitle"
        class="text-[12.5px] leading-snug text-ink-3 sm:text-[13px]"
        :style="{ marginTop: 4 - 2 * progress + 'px', opacity: Math.max(0, 1 - progress * 1.6) }"
      >
        {{ subtitle }}
      </p>
    </div>
    <div class="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
      <slot name="actions" />
    </div>
  </div>
</template>