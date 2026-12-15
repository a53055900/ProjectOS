<script setup lang="ts">
/** 顶部玻璃工具条：搜索 / 待办 / 快捷新增 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAppStore } from '@/stores/app'
import { usePermission } from '@/composables/usePermission'
import { getStoredServerSession } from '@/data/serverSession'
import { ROLE_OPTIONS, type Role } from '@/constants/permissions'
import { Bell, Check, ChevronRight, Menu, Plus, Search, UserCog } from '@lucide/vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import { dashboardService } from '@/services/dashboardService'
import type { TodoItem } from '@/models'
import PrimaryNav from './PrimaryNav.vue'
import { useTodoDone } from '@/composables/useTodoDone'

const props = defineProps<{ todoCount?: number }>()
const emit = defineEmits<{ quickAdd: [] }>()

const router = useRouter()
const app = useAppStore()
const { role, setRole } = usePermission()
const serverSession = computed(() => getStoredServerSession())
const canSwitchRole = computed(() => serverSession.value?.role !== 'worker')

const roleOptions = ROLE_OPTIONS

function onRoleChange(v?: string | number) {
  void setRole(String(v ?? 'owner') as Role)
}


/* ----------------------------- 通知中心（待办 / 预警） ----------------------------- */
const bellOpen = ref(false)
const bellLoading = ref(false)
const items = ref<TodoItem[]>([])
const bellRoot = ref<HTMLElement | null>(null)

/* 与待办中心共用「已处理」状态：处理过的条目不再出现在铃铛里，数字才对得上 */
const { doneMap } = useTodoDone()
const openItems = computed(() => items.value.filter((i) => !doneMap.value[i.id]))
const highCount = computed(() => openItems.value.filter((i) => i.priority === 'high').length)
const topItems = computed(() => openItems.value.slice(0, 6))

async function toggleBell() {
  bellOpen.value = !bellOpen.value
  if (bellOpen.value && !items.value.length) {
    bellLoading.value = true
    try {
      items.value = await dashboardService.todos()
    } finally {
      bellLoading.value = false
    }
  }
}

function openItem(t: TodoItem) {
  bellOpen.value = false
  void router.push(t.route || '/todos')
}

function onDocClick(e: MouseEvent) {
  if (bellOpen.value && bellRoot.value && !bellRoot.value.contains(e.target as Node)) bellOpen.value = false
}
onMounted(() => document.addEventListener('click', onDocClick))
onUnmounted(() => document.removeEventListener('click', onDocClick))
</script>

<template>
  <header class="no-print relative z-20 flex h-16 shrink-0 items-center gap-2 border-b border-glass-line px-3 sm:px-4">
    <!-- 移动端菜单 -->
    <button
      type="button"
      class="focus-ring grid h-9 w-9 shrink-0 place-items-center rounded-[13px] text-ink-2 transition-colors hover:bg-nv-4 lg:hidden"
      aria-label="打开导航菜单" @click="app.toggleMobileSidebar()"
    >
      <Menu class="h-4.5 w-4.5" />
    </button>

    <!-- 品牌：顶栏左侧固定，不再和页面标题重复 -->
    <RouterLink to="/" class="focus-ring flex shrink-0 items-center gap-2.5 rounded-[14px] pr-1">
      <span class="relative h-11 w-[74px] shrink-0">
        <img src="/brand/logo-mark-onlight.png" alt="天讯未来科技" class="logo-light absolute inset-0 h-full w-full object-contain" />
        <img src="/brand/logo-mark.png" alt="" aria-hidden="true" class="logo-dark absolute inset-0 h-full w-full object-contain" />
      </span>
      <span class="hidden min-w-0 leading-tight xl:block">
        <span class="t-display block truncate text-[14px] font-semibold text-ink-1">弱电项目工作台</span>
        <span class="block truncate text-[11.5px] text-ink-4">天讯未来科技</span>
      </span>
    </RouterLink>

    <!-- 一级导航：桌面横向铺开，窄屏收进抽屉 -->
    <div class="ml-1 hidden min-w-0 flex-1 lg:block">
      <PrimaryNav />
    </div>
    <div class="min-w-0 flex-1 lg:hidden" />

    <!-- 当前角色（客户端 RBAC 演示切换器） -->
    <div v-if="canSwitchRole" class="hidden shrink-0 items-center gap-1.5 xl:flex" title="当前角色（权限演示）">
      <UserCog class="h-4 w-4 shrink-0 text-ink-3" />
      <GlassInput
        :model-value="role"
        :options="roleOptions"
        size="sm"
        class="w-[104px]"
        @update:model-value="onRoleChange"
      />
    </div>

    <!-- 搜索 -->
    <button
      type="button"
      class="focus-ring group flex h-9 items-center gap-2 rounded-[13px] border border-glass-line bg-nv-2 px-3 text-ink-3 transition-colors hover:border-glass-line-2 hover:text-ink-2"
      aria-label="全局搜索" @click="app.openSearch(true)"
    >
      <Search class="h-4 w-4" />
      <span class="hidden text-[12.5px] xl:inline">搜索项目 / 设备 / IP…</span>
      <kbd
        class="ml-1 hidden rounded-[6px] bg-nv-4 px-1.5 py-0.5 text-[12px] text-ink-3 xl:inline"
        >⌘K</kbd
      >
    </button>

    <!-- 通知中心 -->
    <div ref="bellRoot" class="relative shrink-0">
      <button
        type="button"
        class="focus-ring relative grid h-9 w-9 place-items-center rounded-[13px] text-ink-2 transition-colors hover:bg-nv-4 hover:text-ink-1"
        :class="bellOpen ? 'bg-nv-4 text-ink-1' : ''"
        title="通知与待办" aria-label="通知与待办" :aria-expanded="bellOpen"
        @click.stop="toggleBell"
      >
        <Bell class="h-4.5 w-4.5" />
        <span
          v-if="(props.todoCount ?? 0) > 0"
          class="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-risk px-1 text-[10.5px] font-semibold text-white"
          style="animation: pulse-ring 2.4s infinite"
        >
          {{ props.todoCount }}
        </span>
      </button>

      <Transition name="v-fade">
        <div
          v-if="bellOpen"
          class="glass glass-opaque absolute right-0 top-11 z-50 w-[min(320px,calc(100vw-80px))] overflow-hidden rounded-2xl p-0 shadow-xl"
        >
          <div class="flex items-center justify-between border-b border-glass-line px-4 py-2.5">
            <div class="flex items-center gap-1.5">
              <span class="text-[13px] font-semibold text-ink-1">通知与待办</span>
              <span v-if="openItems.length" class="rounded-full bg-nv-4 px-1.5 text-[12px] text-ink-3">{{ openItems.length }}</span>
            </div>
            <span v-if="highCount" class="text-[12px] text-risk">{{ highCount }} 条紧急</span>
          </div>

          <div v-if="bellLoading" class="px-4 py-6 text-center text-[12px] text-ink-4">正在汇总…</div>
          <div v-else-if="!topItems.length" class="flex flex-col items-center gap-1.5 px-4 py-7">
            <Check class="h-5 w-5 text-ok" />
            <p class="text-[12.5px] text-ink-3">今天没有待处理事项</p>
          </div>
          <ul v-else class="fade-b max-h-[320px] overflow-y-auto scroll-thin">
            <li v-for="t in topItems" :key="t.id">
              <button
                type="button"
                class="flex w-full items-start gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-nv-2"
                @click="openItem(t)"
              >
                <span
                  class="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
                  :class="t.priority === 'high' ? 'bg-risk' : t.priority === 'medium' ? 'bg-warn' : 'bg-ink-4'"
                />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[12.5px] text-ink-1">{{ t.title }}</span>
                  <span class="mt-0.5 block truncate text-[12px] text-ink-4">{{ t.desc }}</span>
                </span>
                <ChevronRight class="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-4" />
              </button>
            </li>
          </ul>

          <button
            type="button"
            class="flex w-full items-center justify-center gap-1 border-t border-glass-line px-4 py-2.5 text-[12px] text-accent transition-colors hover:bg-nv-2"
            @click="bellOpen = false; router.push('/todos')"
          >
            查看全部待办
            <ChevronRight class="h-3.5 w-3.5" />
          </button>
        </div>
      </Transition>
    </div>

    <!-- 快捷新增 -->
    <GlassButton variant="primary" size="sm" class="shrink-0" title="快捷新增" @click="emit('quickAdd')">
      <Plus class="h-4 w-4" :stroke-width="2.4" />
      <span class="sr-only xl:not-sr-only">快捷新增</span>
    </GlassButton>
  </header>
</template>
