<script setup lang="ts">
/** 玻璃侧边栏：桌面悬浮式，可折叠；顶部含项目快速切换 */
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NAV_GROUPS, SETTINGS_ITEM } from '@/config/nav'
import { useAppStore } from '@/stores/app'
import { usePermission } from '@/composables/usePermission'
import GlassInput from '@/components/glass/GlassInput.vue'
import { Hexagon, PanelLeftClose, PanelLeftOpen } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const { canView } = usePermission()

const collapsed = computed(() => app.settings.sidebarCollapsed)

/** 按当前角色过滤菜单，并去掉被过滤空的分组；无 perm 的项默认放行 */
const navGroups = computed(() =>
  NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((it) => !it.perm || canView(it.perm)) })).filter(
    (g) => g.items.length > 0,
  ),
)
const showSettings = computed(() => !SETTINGS_ITEM.perm || canView(SETTINGS_ITEM.perm))

const projectOptions = computed(() => [
  { value: '', label: '全部项目' },
  ...app.projects.map((p) => ({ value: p.id, label: p.name })),
])

function isActive(to: string) {
  if (to === '/') return route.path === '/'
  return route.path === to || route.path.startsWith(to + '/')
}

function switchProject(id?: string | number) {
  const pid = String(id ?? '')
  void app.setCurrentProject(pid)
  if (pid) void router.push(`/projects/${pid}`)
}
</script>

<template>
  <aside
    class="relative z-30 flex h-full shrink-0 flex-col transition-[width] duration-[420ms] ease-[cubic-bezier(0.32,0.72,0,1)]"
    :style="{ width: collapsed ? '76px' : '236px' }"
  >
    <div class="glass glass-strong flex h-full flex-col overflow-hidden rounded-[26px]">
      <!-- Logo -->
      <div class="flex items-center gap-2.5 px-4 pt-5 pb-3">
        <div
          class="grid h-9 w-9 shrink-0 place-items-center rounded-[13px] bg-[linear-gradient(145deg,#0A84FF,#5E5CE6)] text-white shadow-[0_8px_20px_-8px_rgba(10,132,255,0.9)]"
        >
          <Hexagon class="h-4.5 w-4.5" :stroke-width="2.2" />
        </div>
        <div v-if="!collapsed" class="min-w-0">
          <p class="t-display truncate text-[14px] font-semibold text-ink-1">工程项目中台</p>
          <p class="truncate text-[10.5px] text-ink-4">项目全生命周期施工管理</p>
        </div>
      </div>

      <!-- 当前项目切换 -->
      <div v-if="!collapsed" class="px-3 pb-3">
        <p class="mb-1.5 px-1 text-[10.5px] font-medium tracking-wide text-ink-4">当前项目</p>
        <GlassInput
          size="sm"
          :model-value="app.settings.currentProjectId"
          :options="projectOptions"
          @update:model-value="switchProject"
        />
      </div>
      <div v-else class="mx-auto mb-2 h-px w-8 bg-nv-5" />

      <!-- 菜单 -->
      <nav class="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 pb-2">
        <div v-for="group in navGroups" :key="group.title" class="mb-3">
          <p v-if="!collapsed" class="mb-1 px-2 text-[10.5px] font-medium tracking-wider text-ink-4">
            {{ group.title }}
          </p>
          <div v-else class="mx-auto mb-2 h-px w-6 bg-nv-4" />
          <ul class="space-y-0.5">
            <li v-for="item in group.items" :key="item.to">
              <RouterLink
                :to="item.to"
                class="group relative flex items-center gap-2.5 rounded-[13px] px-2.5 py-2 text-[13px] transition-all duration-200"
                :class="
                  isActive(item.to)
                    ? 'bg-nv-5 text-ink-1 shadow-[0_1px_0_0_rgba(255,255,255,0.1)_inset]'
                    : 'text-ink-2 hover:bg-nv-3 hover:text-ink-1'
                "
                :title="collapsed ? item.label : undefined"
              >
                <span
                  v-if="isActive(item.to)"
                  class="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-accent shadow-[0_0_10px_#0A84FF]"
                />
                <component :is="item.icon" class="h-4.5 w-4.5 shrink-0" :stroke-width="1.9" />
                <span v-if="!collapsed" class="truncate">{{ item.label }}</span>
              </RouterLink>
            </li>
          </ul>
        </div>
      </nav>

      <!-- 底部：设置 + 折叠 -->
      <div class="hairline-t flex items-center gap-1 px-3 py-3">
        <RouterLink
          v-if="showSettings"
          :to="SETTINGS_ITEM.to"
          class="flex min-w-0 flex-1 items-center gap-2.5 rounded-[13px] px-2.5 py-2 text-[13px] transition-colors"
          :class="
            isActive(SETTINGS_ITEM.to)
              ? 'bg-nv-5 text-ink-1'
              : 'text-ink-2 hover:bg-nv-3 hover:text-ink-1'
          "
        >
          <component :is="SETTINGS_ITEM.icon" class="h-4.5 w-4.5 shrink-0" :stroke-width="1.9" />
          <span v-if="!collapsed" class="truncate">系统设置</span>
        </RouterLink>
        <button
          type="button"
          class="focus-ring grid h-8 w-8 shrink-0 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-nv-4 hover:text-ink-1"
          :title="collapsed ? '展开侧边栏' : '收起侧边栏'"
          @click="app.toggleSidebar()"
        >
          <PanelLeftClose v-if="!collapsed" class="h-4 w-4" />
          <PanelLeftOpen v-else class="h-4 w-4" />
        </button>
      </div>
    </div>
  </aside>
</template>
