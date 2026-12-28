<script setup lang="ts">
/** 移动端底部导航：磨砂透镜（Canvas 2D）
 *  材质与动作见 components/layout/FrostedLensNav.vue；
 *  这里只负责把路由与权限映射成五个入口，并承接跳转。
 */
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { MOBILE_NAV } from '@/config/nav'
import { usePermission } from '@/composables/usePermission'
import FrostedLensNav, { type LensNavItem } from '@/components/layout/FrostedLensNav.vue'

const route = useRoute()
const router = useRouter()
const { canView } = usePermission()

/** 24×24 描边路径：工作台 / 项目 / 任务 / 日报 / 待办 */
const ICONS: Record<string, string[]> = {
  '/': ['M3.2 3.2h7.2v8.4H3.2z M13.6 3.2h7.2v5.2h-7.2z M13.6 11.6h7.2v9.2h-7.2z M3.2 14.8h7.2v6H3.2z'],
  '/projects': [
    'M4 20.4h16a2 2 0 0 0 2-2V8.2a2 2 0 0 0-2-2h-7.7a2 2 0 0 1-1.7-.9l-.8-1.3a2 2 0 0 0-1.7-.9H4a2 2 0 0 0-2 2v13.2a2 2 0 0 0 2 2z',
    'M8.4 10.6v3.4 M12 10.6v1.8 M15.6 10.6v4.6',
  ],
  '/tasks': ['M3.4 6.2l1.9 1.9 3.2-3.2 M3.4 13l1.9 1.9 3.2-3.2 M11.4 6.6h9.2 M11.4 13.4h9.2 M11.4 19.8h9.2'],
  '/reports': [
    'M15.8 3.6h2.3a2 2 0 0 1 2 2v13.4a2 2 0 0 1-2 2H5.9a2 2 0 0 1-2-2V5.6a2 2 0 0 1 2-2h2.3',
    'M9 2.4h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1z',
    'M8.4 12h7.2 M8.4 16.2h4.8',
  ],
  '/todos': [
    'M18.2 8.4a6.4 6.4 0 1 0-12.4 0c0 6 2.4 7.4-1.1 8.5a1 1 0 0 0-.3 1.9h16a1 1 0 0 0-.3-1.9c-3.5-1.1-1.1-2.5-1.1-8.5',
    'M9.9 21.2a2.4 2.4 0 0 0 4.2 0',
  ],
}

const navItems = computed(() => MOBILE_NAV.filter((it) => !it.perm || canView(it.perm)))

const items = computed<LensNavItem[]>(() =>
  navItems.value.map((it) => ({
    label: it.label,
    paths: ICONS[it.to] ?? ICONS['/'] ?? [],
  })),
)

function activeIndex() {
  const list = navItems.value
  const i = list.findIndex((it) => (it.to === '/' ? route.path === '/' : route.path.startsWith(it.to)))
  return i >= 0 ? i : 0
}

const model = computed({
  get: () => activeIndex(),
  set: (i: number) => {
    const target = navItems.value[i]
    if (!target) return
    if (target.to === '/' ? route.path !== '/' : !route.path.startsWith(target.to)) void router.push(target.to)
  },
})
</script>

<template>
  <nav
    aria-label="主要功能"
    class="lens-dock fixed bottom-0 left-0 right-0 z-40 lg:hidden"
    :style="{ paddingBottom: 'calc(8px + env(safe-area-inset-bottom))' }"
  >
    <div class="mx-auto w-[92%] max-w-[520px]">
      <FrostedLensNav :model-value="model" :items="items" @update:model-value="(v) => (model = v)" />
    </div>
  </nav>
</template>

<style scoped>
/* 底部渐隐：内容滚到导航底下时先淡出，磨砂底座才不显"透字" */
.lens-dock {
  padding-top: 22px;
  background: linear-gradient(
    to top,
    rgba(244, 245, 248, 0.94) 0%,
    rgba(244, 245, 248, 0.82) 42%,
    rgba(244, 245, 248, 0) 100%
  );
}
</style>

<!-- 同理：深色块必须非 scoped，否则选择器会退化到 html 上 -->
<style>
[data-theme='dark'] .lens-dock {
  background: linear-gradient(
    to top,
    rgba(10, 10, 12, 0.94) 0%,
    rgba(10, 10, 12, 0.82) 42%,
    rgba(10, 10, 12, 0) 100%
  );
}
</style>
