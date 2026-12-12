<script setup lang="ts">
/** 顶栏一级导航：概览 / 项目执行 / 资源与交付 / 商务经营 / 风险与质量 / 组织与协作
 *  点一级 = 跳到该组第一个有权限的页面；当前路由落在哪组，哪组高亮。
 */
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NAV_GROUPS } from '@/config/nav'
import { usePermission } from '@/composables/usePermission'

const route = useRoute()
const router = useRouter()
const { canView } = usePermission()

const groups = computed(() =>
  NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((it) => !it.perm || canView(it.perm)) })).filter(
    (g) => g.items.length > 0,
  ),
)

function inGroup(to: string) {
  if (to === '/') return route.path === '/'
  return route.path === to || route.path.startsWith(to + '/')
}

const activeTitle = computed(() => groups.value.find((g) => g.items.some((it) => inGroup(it.to)))?.title ?? '')

function go(group: (typeof groups.value)[number]) {
  const first = group.items[0]
  if (first) router.push(first.to)
}
</script>

<template>
  <nav class="nav-rail scroll-thin flex min-w-0 items-center gap-1 overflow-x-auto" aria-label="一级导航">
    <button
      v-for="g in groups"
      :key="g.title"
      type="button"
      class="nav-pill group shrink-0"
      :class="activeTitle === g.title ? 'nav-pill--on' : ''"
      :aria-current="activeTitle === g.title ? 'page' : undefined"
      @click="go(g)"
    >
      <component :is="g.icon" class="h-4 w-4" :stroke-width="activeTitle === g.title ? 2.2 : 1.8" />
      <span>{{ g.title }}</span>
    </button>
  </nav>
</template>