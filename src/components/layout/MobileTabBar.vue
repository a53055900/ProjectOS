<script setup lang="ts">
/** 移动端底部浮动导航
 *  动效：选中项背后的胶囊沿横向流动（前沿先到、后沿跟上，中途拉长压扁），图标先缩后弹。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { MOBILE_NAV } from '@/config/nav'
import { usePermission } from '@/composables/usePermission'

const route = useRoute()
const { canView } = usePermission()

/** 按角色过滤底部导航 */
const items = computed(() => MOBILE_NAV.filter((it) => !it.perm || canView(it.perm)))

function isActive(to: string) {
  if (to === '/') return route.path === '/'
  return route.path.startsWith(to)
}

/* ---------------- 胶囊指示器 ---------------- */
const bar = ref<HTMLElement | null>(null)
const pill = ref({ left: 0, width: 0, ready: false })
const stretch = ref(false)

function measure() {
  const host = bar.value
  if (!host) return
  const idx = items.value.findIndex((it) => isActive(it.to))
  const el = host.querySelectorAll<HTMLElement>('.tab-item')[idx >= 0 ? idx : 0]
  if(idx < 0) { pill.value.ready = false; return }
  if (!el) return
  const prevLeft = pill.value.left
  const prevWidth = pill.value.width
  pill.value = { left: el.offsetLeft, width: el.offsetWidth, ready: true }
  if (prevWidth && Math.abs(prevLeft - pill.value.left) > 8) {
    stretch.value = true
    window.setTimeout(() => (stretch.value = false), 420)
  }
}

onMounted(() => { void nextTick(measure); window.addEventListener('resize',measure) })
onUnmounted(() => window.removeEventListener('resize',measure))
watch(() => [route.path, items.value.length], () => nextTick(measure))
</script>

<template>
  <nav aria-label="主要功能"
    class="tabbar-dock fixed bottom-0 left-0 right-0 z-40 px-3 max-[280px]:px-1 lg:hidden"
    :style="{ paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom))' }"
  >
    <div
      ref="bar"
      class="tabbar relative flex items-stretch justify-around gap-1 rounded-[24px] p-1.5 max-[280px]:gap-0 max-[280px]:p-1"
    >
      <!-- 流动胶囊：位置与宽度分开过渡，形成前沿先到、后沿跟上的拉伸感 -->
      <span
        v-if="pill.ready"
        class="tab-pill pointer-events-none absolute top-1.5 bottom-1.5 rounded-[16px]"
        :style="{
          left: pill.left + 'px',
          width: pill.width + 'px',
          transform: stretch ? 'scaleX(1.14) scaleY(0.9)' : 'scaleX(1) scaleY(1)',
          transition: 'left 400ms var(--spring-soft), width 400ms var(--spring-soft), transform 400ms var(--spring)',
        }"
      />
      <RouterLink
        v-for="item in items"
        :key="item.to"
        :to="item.to"
        class="tab-item relative z-10 flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-[16px] px-0.5 py-2 transition-colors duration-200"
        :class="isActive(item.to) ? 'text-ink-1' : 'text-ink-3'"
      >
        <component
          :is="item.icon"
          class="h-5 w-5"
          :stroke-width="isActive(item.to) ? 2.2 : 1.8"
          :style="isActive(item.to) ? { animation: 'm-icon-pop 360ms var(--spring) both' } : undefined"
        />
        <span
          class="whitespace-nowrap text-[12px] font-medium leading-none transition-colors duration-200 max-[280px]:text-[10px]"
          :class="isActive(item.to) ? 'text-ink-1' : 'text-ink-4'"
        >
          {{ item.label }}
        </span>
      </RouterLink>
    </div>
  </nav>
</template>