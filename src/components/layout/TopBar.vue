<script setup lang="ts">
/** 顶部玻璃工具条：搜索 / 待办 / 快捷新增 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from '@/stores/app'
import { usePermission } from '@/composables/usePermission'
import { getStoredServerSession } from '@/data/serverSession'
import { ROLE_OPTIONS, type Role } from '@/constants/permissions'
import { Bell, Check, ChevronRight, Menu, Plus, Search, UserCog } from '@lucide/vue'
import { Hexagon } from '@lucide/vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import { dashboardService } from '@/services/dashboardService'
import type { TodoItem } from '@/models'

const props = defineProps<{ todoCount?: number }>()
const emit = defineEmits<{ quickAdd: [] }>()

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const { role, setRole } = usePermission()
const serverSession = computed(() => getStoredServerSession())
const canSwitchRole = computed(() => serverSession.value?.role !== 'worker')

const title = computed(() => (route.meta.title as string) ?? '工作台')
const roleOptions = ROLE_OPTIONS

function onRoleChange(v?: string | number) {
  void setRole(String(v ?? 'owner') as Role)
}

const CRUMB: Record<string, string> = {
  '/': '弱电项目工作台',
}

/* ----------------------------- 通知中心（待办 / 预警） ----------------------------- */
const bellOpen = ref(false)
const bellLoading = ref(false)
const items = ref<TodoItem[]>([])
const bellRoot = ref<HTMLElement | null>(null)

const highCount = computed(() => items.value.filter((i) => i.priority === 'high').length)
const topItems = computed(() => items.value.slice(0, 6))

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
  <header class="glass relative z-20 flex h-14 shrink-0 items-center gap-2 rounded-[20px] px-3 sm:px-4">
    <!-- 移动端菜单 -->
    <button
      type="button"
      class="focus-ring grid h-9 w-9 shrink-0 place-items-center rounded-[13px] text-ink-2 transition-colors hover:bg-nv-4 lg:hidden"
      @click="app.toggleMobileSidebar()"
    >
      <Menu class="h-4.5 w-4.5" />
    </button>

    <div class="flex items-center gap-2 lg:hidden">
      <div
        class="grid h-7 w-7 place-items-center rounded-[10px] bg-[linear-gradient(145deg,#0A84FF,#5E5CE6)] text-white"
      >
        <Hexagon class="h-3.5 w-3.5" :stroke-width="2.4" />
      </div>
    </div>

    <div class="min-w-0 flex-1">
      <p class="hidden truncate text-[13.5px] text-ink-3 sm:block">
        {{ CRUMB[route.path] ?? '弱电项目工作台' }}
        <span v-if="title !== '工作台'" class="text-ink-4"> / </span>
        <span v-if="title !== '工作台'" class="text-ink-2">{{ title }}</span>
      </p>
      <p class="truncate text-[13.5px] font-medium text-ink-1 sm:hidden">{{ title }}</p>
    </div>

    <!-- 当前角色（客户端 RBAC 演示切换器） -->
    <div v-if="canSwitchRole" class="hidden shrink-0 items-center gap-1.5 sm:flex" title="当前角色（权限演示）">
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
      @click="app.openSearch(true)"
    >
      <Search class="h-4 w-4" />
      <span class="hidden text-[12.5px] md:inline">搜索项目 / 设备 / IP…</span>
      <kbd
        class="ml-1 hidden rounded-[6px] bg-nv-4 px-1.5 py-0.5 text-[10px] text-ink-3 lg:inline"
        >⌘K</kbd
      >
    </button>

    <!-- 通知中心 -->
    <div ref="bellRoot" class="relative shrink-0">
      <button
        type="button"
        class="focus-ring relative grid h-9 w-9 place-items-center rounded-[13px] text-ink-2 transition-colors hover:bg-nv-4 hover:text-ink-1"
        :class="bellOpen ? 'bg-nv-4 text-ink-1' : ''"
        title="通知与待办"
        @click.stop="toggleBell"
      >
        <Bell class="h-4.5 w-4.5" />
        <span
          v-if="(props.todoCount ?? 0) > 0"
          class="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-risk px-1 text-[9.5px] font-semibold text-white"
          style="animation: pulse-ring 2.4s infinite"
        >
          {{ props.todoCount }}
        </span>
      </button>

      <Transition name="v-fade">
        <div
          v-if="bellOpen"
          class="glass glass-strong absolute right-0 top-11 z-50 w-[320px] overflow-hidden rounded-2xl p-0 shadow-xl sm:w-[360px]"
        >
          <div class="flex items-center justify-between border-b border-glass-line px-4 py-2.5">
            <div class="flex items-center gap-1.5">
              <span class="text-[13px] font-semibold text-ink-1">通知与待办</span>
              <span v-if="items.length" class="rounded-full bg-nv-4 px-1.5 text-[10.5px] text-ink-3">{{ items.length }}</span>
            </div>
            <span v-if="highCount" class="text-[10.5px] text-risk">{{ highCount }} 条紧急</span>
          </div>

          <div v-if="bellLoading" class="px-4 py-6 text-center text-[12px] text-ink-4">正在汇总…</div>
          <div v-else-if="!topItems.length" class="flex flex-col items-center gap-1.5 px-4 py-7">
            <Check class="h-5 w-5 text-ok" />
            <p class="text-[12.5px] text-ink-3">今天没有待处理事项</p>
          </div>
          <ul v-else class="max-h-[320px] overflow-y-auto scroll-thin">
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
                  <span class="mt-0.5 block truncate text-[11px] text-ink-4">{{ t.desc }}</span>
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
    <GlassButton variant="primary" size="sm" class="shrink-0" @click="emit('quickAdd')">
      <Plus class="h-4 w-4" :stroke-width="2.4" />
      <span class="hidden sm:inline">快捷新增</span>
    </GlassButton>
  </header>
</template>
