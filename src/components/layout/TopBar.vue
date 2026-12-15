<script setup lang="ts">
/** 顶部玻璃工具条：搜索 / 待办 / 快捷新增 */
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from '@/stores/app'
import { usePermission } from '@/composables/usePermission'
import { ROLE_OPTIONS, type Role } from '@/constants/permissions'
import { Bell, Menu, Plus, Search, UserCog } from '@lucide/vue'
import { Hexagon } from '@lucide/vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'

const props = defineProps<{ todoCount?: number }>()
const emit = defineEmits<{ quickAdd: [] }>()

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const { role, setRole } = usePermission()

const title = computed(() => (route.meta.title as string) ?? '工作台')
const roleOptions = ROLE_OPTIONS

function onRoleChange(v?: string | number) {
  void setRole(String(v ?? 'owner') as Role)
}

const CRUMB: Record<string, string> = {
  '/': '工程项目中台',
}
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
        {{ CRUMB[route.path] ?? '工程项目中台' }}
        <span v-if="title !== '工作台'" class="text-ink-4"> / </span>
        <span v-if="title !== '工作台'" class="text-ink-2">{{ title }}</span>
      </p>
      <p class="truncate text-[13.5px] font-medium text-ink-1 sm:hidden">{{ title }}</p>
    </div>

    <!-- 当前角色（客户端 RBAC 演示切换器） -->
    <div class="hidden shrink-0 items-center gap-1.5 sm:flex" title="当前角色（权限演示）">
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

    <!-- 待办 -->
    <button
      type="button"
      class="focus-ring relative grid h-9 w-9 shrink-0 place-items-center rounded-[13px] text-ink-2 transition-colors hover:bg-nv-4 hover:text-ink-1"
      title="待办中心"
      @click="router.push('/todos')"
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

    <!-- 快捷新增 -->
    <GlassButton variant="primary" size="sm" class="shrink-0" @click="emit('quickAdd')">
      <Plus class="h-4 w-4" :stroke-width="2.4" />
      <span class="hidden sm:inline">快捷新增</span>
    </GlassButton>
  </header>
</template>
