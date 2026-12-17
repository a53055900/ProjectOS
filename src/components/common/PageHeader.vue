<script setup lang="ts">
/** 页面标题区：大标题 + 副标题 + 右侧操作
 *  动效：页面顶部吸顶，随滚动距离连续缩小字号并渐显毛玻璃；滚到底部收起为准导航条高度。
 */
import { computed, onMounted, onUnmounted, ref, type Component } from 'vue'
import { useRoute } from 'vue-router'
import { NAV_GROUPS, SETTINGS_ITEM } from '@/config/nav'

const props = defineProps<{ title: string; subtitle?: string; icon?: Component }>()

/* 没显式传图标时，按当前路由在导航表里找：全站页头自动带同一套图标，
   不用三十多个页面各写一遍（项目详情这类不在导航里的页面就不显示） */
const route = useRoute()
const autoIcon = computed<Component | undefined>(() => {
  const all = [...NAV_GROUPS.flatMap((g) => g.items), SETTINGS_ITEM]
  return all.find((it) => it.to === route.path || (it.to !== '/' && route.path.startsWith(it.to + '/')))?.icon
})
const headIcon = computed(() => props.icon ?? autoIcon.value)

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
      '--ph-a': (0.97 * progress).toFixed(3),
      backdropFilter: progress > 0.02 ? `blur(${(progress * 20).toFixed(1)}px) saturate(180%)` : 'none',
      WebkitBackdropFilter: progress > 0.02 ? `blur(${(progress * 20).toFixed(1)}px) saturate(180%)` : 'none',
      boxShadow: progress > 0.55 ? 'inset 0 1px 0 rgba(255,255,255,0.5), 0 16px 30px -28px rgba(0,0,0,0.5)' : 'none',
      borderBottom: progress > 0.35 ? '0.5px solid var(--color-glass-line)' : '0.5px solid transparent',
      borderRadius: progress > 0.02 ? '0' : '14px',
      zIndex: 12,
    }"
  >
    <span class="ph-fill" :style="{ opacity: progress }" aria-hidden="true" />
    <div class="flex min-w-0 items-center gap-3">
      <span
        v-if="headIcon"
        class="hidden h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-[linear-gradient(145deg,#0A84FF,#5E5CE6)] text-white shadow-[0_12px_26px_-14px_rgba(10,132,255,0.9)] sm:grid"
        :style="{ transform: `scale(${1 - progress * 0.12})`, opacity: 1 - progress * 0.15 }"
      >
        <component :is="headIcon" class="h-5 w-5" :stroke-width="2" />
      </span>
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
    </div>
    <!-- 手机上操作按钮单独占一行：和标题挤在同一行会把「新建项目」压成两行 -->
    <div
      v-if="$slots.actions"
      class="ph-actions flex w-full min-w-0 max-w-full flex-wrap items-center justify-end gap-2 [&_button]:whitespace-nowrap sm:w-auto"
    >
      <slot name="actions" />
    </div>
  </div>
</template>