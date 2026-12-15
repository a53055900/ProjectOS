<script setup lang="ts">
/** 移动端底部浮动导航 */
import { computed } from 'vue'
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
</script>

<template>
  <nav
    class="fixed bottom-0 left-0 right-0 z-40 px-3 lg:hidden"
    :style="{ paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom))' }"
  >
    <div
      class="glass glass-strong flex items-stretch justify-around gap-1 rounded-[24px] p-1.5 shadow-[0_20px_50px_-18px_rgba(0,0,0,0.9)]"
    >
      <RouterLink
        v-for="item in items"
        :key="item.to"
        :to="item.to"
        class="relative flex flex-1 flex-col items-center gap-0.5 rounded-[18px] py-2 transition-colors duration-200"
        :class="isActive(item.to) ? 'bg-nv-5 text-ink-1' : 'text-ink-3'"
      >
        <span
          v-if="isActive(item.to)"
          class="absolute inset-x-4 top-0 h-[2px] rounded-full bg-accent shadow-[0_0_8px_#0A84FF]"
        />
        <component :is="item.icon" class="h-5 w-5" :stroke-width="isActive(item.to) ? 2.2 : 1.8" />
        <span class="text-[10px] font-medium">{{ item.label }}</span>
      </RouterLink>
    </div>
  </nav>
</template>
