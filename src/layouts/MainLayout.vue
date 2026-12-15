<script setup lang="ts">
import OfflineBanner from '@/components/OfflineBanner.vue'
import MigrationPrompt from '@/components/MigrationPrompt.vue'
/**
 * 主布局
 * 桌面：Sidebar + Main（页面内可再分 Detail Panel）
 * 平板：Sidebar 抽屉化
 * 手机：底部浮动导航
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppSidebar from '@/components/layout/AppSidebar.vue'
import TopBar from '@/components/layout/TopBar.vue'
import MobileTabBar from '@/components/layout/MobileTabBar.vue'
import GlobalSearch from '@/components/layout/GlobalSearch.vue'
import QuickAddSheet from '@/components/layout/QuickAddSheet.vue'
import GlassToastHost from '@/components/glass/GlassToastHost.vue'
import { useAppStore } from '@/stores/app'
import { dashboardService } from '@/services/dashboardService'
import { useTheme } from '@/composables/useTheme'
import { useToast } from '@/composables/useToast'

const route = useRoute()
const app = useAppStore()
const { err: toastErr } = useToast()

const todos = ref(0)
const quickAddOpen = ref(false)
const searchOpen = computed({
  get: () => app.searchOpen,
  set: (v: boolean) => app.openSearch(v),
})

async function loadTodos() {
  const list = await dashboardService.todos()
  todos.value = list.length
}

onMounted(async () => {
  try {
    await app.init()
  } catch (e) {
    toastErr('数据初始化失败：' + (e instanceof Error ? e.message : String(e)))
  }
  useTheme()
  await loadTodos()
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      app.openSearch(true)
    }
  })
})

watch(() => route.fullPath, loadTodos)
</script>

<template>
  <div class="relative flex h-full w-full overflow-hidden p-0 sm:p-3">
    <!-- 桌面侧边栏 -->
    <div class="hidden lg:block">
      <AppSidebar />
    </div>

    <!-- 平板 / 移动抽屉 -->
    <Transition name="v-fade">
      <div v-if="app.sidebarOpen" class="fixed inset-0 z-[90] lg:hidden">
        <div class="absolute inset-0 bg-black/55 backdrop-blur-[3px]" @click="app.toggleMobileSidebar(false)" />
        <div class="anim-pop absolute left-2 top-2 bottom-2">
          <AppSidebar />
        </div>
      </div>
    </Transition>

    <!-- 主区 -->
    <div class="flex min-w-0 flex-1 flex-col gap-3 lg:pl-3">
      <TopBar :todo-count="todos" @quick-add="quickAddOpen = true" />
      <OfflineBanner />
      <MigrationPrompt />
      <main class="scroll-thin relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-24 lg:pb-1">
        <RouterView v-slot="{ Component }">
          <Transition name="v-fade" mode="out-in">
            <component :is="Component" />
          </Transition>
        </RouterView>
      </main>
    </div>

    <MobileTabBar />
    <GlobalSearch :open="searchOpen" @close="app.openSearch(false)" />
    <QuickAddSheet :open="quickAddOpen" @close="quickAddOpen = false" />
    <GlassToastHost />
  </div>
</template>
