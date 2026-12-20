<script setup lang="ts">
/** 玻璃侧边栏：桌面悬浮式，可折叠；顶部含项目快速切换 */
import { isDemoId } from '@/utils/demoData'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NAV_GROUPS, SETTINGS_ITEM, allNavItems } from '@/config/nav'
import { useFavorites, MAX_FAVORITES } from '@/composables/useFavorites'
import { useAppStore } from '@/stores/app'
import { usePermission } from '@/composables/usePermission'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import { useMyAvatar } from '@/composables/useMyAvatar'
import { getStoredServerSession, logoutFromServer } from '@/data/serverSession'
import { useToast } from '@/composables/useToast'
import { ChevronDown, ChevronRight, LogOut, PanelLeftClose, PanelLeftOpen, UserRound } from '@lucide/vue'

const props = withDefaults(defineProps<{ variant?: 'section' | 'full' }>(), { variant: 'section' })

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const { canView, role } = usePermission()

const collapsed = computed(() => app.settings.sidebarCollapsed)

/* ---------- 当前登录账号 / 退出登录 ---------- */
const toast = useToast()
const session = getStoredServerSession()
const accountName = computed(() => session?.username || '管理员')
const accountRole = computed(() => (session?.role === 'worker' ? '一线员工' : '管理员'))

/* 当前账号头像：个人资料页上传后，这里会自动跟着变 */
const { fileId: myAvatarFileId, hue: myAvatarHue, ensureMyAvatar } = useMyAvatar()
onMounted(() => void ensureMyAvatar())
const logoutOpen = ref(false)
const loggingOut = ref(false)

async function doLogout() {
  loggingOut.value = true
  try {
    await logoutFromServer()
    toast.ok('已退出登录')
    window.location.replace('/login.html')
  } catch {
    window.location.replace('/login.html')
  } finally {
    loggingOut.value = false
  }
}

/** 按当前角色过滤菜单，并去掉被过滤空的分组；无 perm 的项默认放行 */
const navGroups = computed(() =>
  NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((it) => !it.perm || canView(it.perm)) })).filter(
    (g) => g.items.length > 0,
  ),
)
const showSettings = computed(() => !SETTINGS_ITEM.perm || canView(SETTINGS_ITEM.perm))

/* 我的常用（r202）：抽屉里先给 4–5 个岗位入口，其余收进分组手风琴 */
const { items: favoriteItems, toggle: toggleFavorite, isPicked: isFavorite, reset: resetFavorites } = useFavorites(role.value)
const favOpen = ref(false)
const favCandidates = computed(() => allNavItems().filter((it) => !it.perm || canView(it.perm)))
const favCount = computed(() => favoriteItems.value.length)

/* 桌面二级栏：只显示当前路由所属那一组，避免六组全摊在左侧变成文字墙；
   抽屉里仍用 variant="full" 显示完整手风琴。 */
const isSection = computed(() => props.variant === 'section')
/* 设置页不属于任何一级分组：进去后左栏要给一个「系统设置」的单组，否则整栏没有选中项 */
const settingsActive = computed(() => isActive(SETTINGS_ITEM.to))
/* 折叠态点分组图标：只为「看这一组」而展开，路由还没跳，所以先用一个临时分组兜住 */
const groupOverride = ref<string | null>(null)
const activeGroup = computed(() => {
  if (settingsActive.value) {
    return { title: '系统设置', icon: SETTINGS_ITEM.icon, items: [SETTINGS_ITEM] }
  }
  if (groupOverride.value) {
    const picked = navGroups.value.find((g) => g.title === groupOverride.value)
    if (picked) return picked
  }
  return navGroups.value.find((g) => g.items.some((it) => isActive(it.to))) ?? navGroups.value[0]
})

/* ---------- 二级菜单：分组手风琴 ---------- */
const GROUP_KEY = 'projectos.nav.expanded'
const DEFAULT_OPEN = ['概览', '项目执行']

function loadExpanded(): string[] {
  try {
    const raw = localStorage.getItem(GROUP_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string')
    }
  } catch {
    /* 隐私模式忽略 */
  }
  return [...DEFAULT_OPEN]
}
const expandedGroups = ref<string[]>(loadExpanded())
const navEl = ref<HTMLElement | null>(null)

function saveExpanded() {
  try {
    localStorage.setItem(GROUP_KEY, JSON.stringify(expandedGroups.value))
  } catch {
    /* 忽略 */
  }
}

function isGroupOpen(title: string) {
  return expandedGroups.value.includes(title)
}

/* 手风琴展开/收起手动覆盖：手机抽屉默认只开「当前所在组」，
   用户点开别的组时记下来，避免一点就被重置 */
const manualOpen = ref<string[] | null>(null)

/**
 * 手机/平板抽屉（variant=full）：39 个入口一次摊开等于没导航。
 * 默认只展开当前所在组，其余收成一行标题；用户手动点开的组优先。
 */
function effectiveGroups(): string[] {
  if (props.variant !== 'full') return expandedGroups.value
  if (manualOpen.value) return manualOpen.value
  const activeTitle = navGroups.value.find((g) => g.items.some((it) => isActive(it.to)))?.title
  return activeTitle ? [activeTitle] : []
}
const expandedView = computed(() => (props.variant === 'full' ? effectiveGroups() : expandedGroups.value))
function isGroupOpenView(title: string) {
  return expandedView.value.includes(title)
}

function toggleGroup(title: string) {
  // 侧栏收成图标态时，点分组只会展开侧栏并定位到该组
  if (collapsed.value) {
    app.toggleSidebar()
    groupOverride.value = title
    expandedGroups.value = [title]
    saveExpanded()
    return
  }
  const cur = effectiveGroups()
  const willOpen = !cur.includes(title)
  const next = willOpen ? [...cur, title] : cur.filter((t) => t !== title)
  manualOpen.value = next
  expandedGroups.value = next
  saveExpanded()
  // 展开后把该组滚进可视区，避免子项被底部账号区裁掉
  if (willOpen) {
    void nextTick(() => {
      const nav = navEl.value
      const el = nav?.querySelector(`[data-nav-group="${title}"]`) as HTMLElement | null
      if (!nav || !el) return
      const nr = nav.getBoundingClientRect()
      const er = el.getBoundingClientRect()
      const below = er.bottom - nr.bottom + 8
      const above = er.top - nr.top - 8
      if (below > 0) nav.scrollTo({ top: nav.scrollTop + below, behavior: 'smooth' })
      else if (above < 0) nav.scrollTo({ top: nav.scrollTop + above, behavior: 'smooth' })
    })
  }
}

function groupHasActive(items: { to: string }[]) {
  return items.some((it) => isActive(it.to))
}

/** 进入某个页面时，自动展开它所在的分组（但不收起别的组），并解除折叠态的临时分组 */
watch(
  () => route.path,
  () => {
    groupOverride.value = null
    const hit = navGroups.value.find((g) => groupHasActive(g.items))
    if (hit && !isGroupOpen(hit.title)) {
      expandedGroups.value = [...expandedGroups.value, hit.title]
      saveExpanded()
    }
  },
  { immediate: true },
)

/**
 * 抽屉（平板/手机）里点菜单后必须把抽屉关掉。
 * 之前只靠点遮罩关闭：点了菜单路由确实变了，但抽屉还盖在上面，
 * 用户看到的是「点了没反应」——库存中心、验收管理这类二级页尤其明显。
 */
function onNavClick() {
  if (!isSection.value) app.toggleMobileSidebar(false)
}

const isDemoCurrent = computed(() => isDemoId(app.currentProject?.id))

const projectOptions = computed(() => {
  const real = app.projects.filter((p) => !isDemoId(p.id)).map((p) => ({ value: p.id, label: p.name }))
  /* 演示项目排在最后并带前缀，避免和管理层看重的真实项目混在一起 */
  const demo = app.projects.filter((p) => isDemoId(p.id)).map((p) => ({ value: p.id, label: `演示 · ${p.name}` }))
  return [{ value: '', label: '全部项目' }, ...real, ...demo]
})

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
    <div class="glass glass-strong flex h-full flex-col overflow-hidden rounded-[24px]">
      <!-- Logo：只在手机抽屉里显示；桌面顶栏已有品牌区 -->
      <div v-if="!isSection" class="flex items-center gap-2.5 px-4 pt-5 pb-3">
        <div class="relative h-11 w-[74px] shrink-0">
          <img src="/brand/logo-mark-onlight.png" alt="天讯未来科技" class="logo-light absolute inset-0 h-full w-full object-contain" />
          <img src="/brand/logo-mark.png" alt="" aria-hidden="true" class="logo-dark absolute inset-0 h-full w-full object-contain" />
        </div>
        <div v-if="!collapsed" class="min-w-0">
          <p class="t-display truncate text-[14px] font-semibold text-ink-1">弱电项目工作台</p>
          <p class="truncate text-[12px] text-ink-4">天讯未来科技 · 弱电施工</p>
        </div>
      </div>

      <!-- 当前项目切换 -->
      <div v-if="!collapsed" class="px-3 pb-3">
        <p class="mb-1.5 px-1 text-[12px] font-medium tracking-wide text-ink-4">当前项目</p>
        <GlassInput
          size="sm"
          :model-value="app.currentProject?.id ?? ''"
          :options="projectOptions"
          @update:model-value="switchProject"
        />
        <span
          v-if="isDemoCurrent"
          class="mt-1.5 ml-1 inline-flex items-center gap-1 rounded-full bg-warn/12 px-2 py-[2px] text-[12px] font-medium text-warn"
        >
          演示项目 · 不计入统计
        </span>
      </div>
      <div v-else class="mx-auto mb-2 h-px w-8 bg-nv-5" />

      <!-- 菜单：桌面为当前一级的二级菜单；抽屉为完整分组手风琴 -->
      <nav ref="navEl" class="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 pb-2">
        <!-- 桌面：单组二级菜单 -->
        <template v-if="isSection">
          <!-- 折叠态只有 76px：标题/计数会被压成单字，直接只留一个组图标做定位 -->
          <!-- 组标签：弱化成小号眉标，避免和下面的可点菜单项抢同一视觉层级 -->
          <div v-if="!collapsed && (activeGroup?.items.length ?? 0) > 1" class="mb-1 flex items-center gap-2 px-2.5 pt-1.5 pb-0.5">
            <span class="min-w-0 flex-1 truncate text-[11px] font-medium tracking-[0.08em] text-ink-4">
              {{ activeGroup?.title }}
            </span>
            <span class="shrink-0 text-[11px] tabular-nums text-ink-4">{{ activeGroup?.items.length }}</span>
          </div>
          <div v-else-if="(activeGroup?.items.length ?? 0) > 1" class="mb-1.5 grid place-items-center pt-1" :title="activeGroup?.title">
            <component :is="activeGroup?.icon" class="h-4 w-4 text-accent/70" :stroke-width="1.9" />
          </div>
          <ul v-if="!collapsed" class="space-y-1">
            <li v-for="item in activeGroup?.items ?? []" :key="item.to">
              <RouterLink
                :to="item.to"
                class="nav-item group relative flex items-center gap-2.5 rounded-[12px] px-2.5 py-[9px] text-[13px]"
                :class="
                  isActive(item.to)
                    ? 'nav-item--solid font-medium'
                    : 'text-ink-2 hover:bg-nv-2 hover:text-ink-1'
                "
              >
                <component
                  :is="item.icon"
                  class="h-4 w-4 shrink-0"
                  :class="isActive(item.to) ? 'text-white' : 'text-ink-3'"
                  :stroke-width="1.9"
                />
                <span class="truncate">{{ item.label }}</span>
              </RouterLink>
            </li>
          </ul>
          <div v-else class="mt-1 space-y-1.5">
            <RouterLink
              v-for="item in activeGroup?.items ?? []"
              :key="item.to"
              :to="item.to"
              class="nav-item mx-auto flex h-10 w-10 items-center justify-center rounded-[12px]"
              :class="isActive(item.to) ? 'nav-item--solid' : 'text-ink-3 hover:bg-nv-3 hover:text-ink-1'"
              :title="item.label"
            >
              <component :is="item.icon" class="h-[18px] w-[18px]" :stroke-width="1.9" />
            </RouterLink>
          </div>
        </template>

        <template v-else-if="!collapsed">
          <!-- 我的常用：岗位默认 4–5 个入口，可自己改 -->
          <div class="mb-2 rounded-[14px] bg-nv-2/60 p-1.5">
            <div class="flex items-center gap-1 px-1.5 pb-1 pt-0.5">
              <span class="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-[0.06em] text-ink-4">我的常用</span>
              <button
                type="button"
                class="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-accent transition-colors hover:bg-accent/10"
                @click="favOpen = true"
              >
                编辑
              </button>
            </div>
            <ul class="space-y-0.5">
              <li v-for="item in favoriteItems" :key="'fav-' + item.to">
                <RouterLink
                  :to="item.to"
                  class="nav-item group relative flex items-center gap-2.5 rounded-[12px] px-2.5 py-[7px] text-[12.5px]"
                  @click="onNavClick"
                  :class="isActive(item.to) ? 'nav-item--on font-medium text-ink-1' : 'text-ink-2 hover:bg-nv-2 hover:text-ink-1'"
                >
                  <component
                    :is="item.icon"
                    class="h-4 w-4 shrink-0"
                    :class="isActive(item.to) ? 'text-accent' : ''"
                    :stroke-width="1.8"
                  />
                  <span class="truncate">{{ item.label }}</span>
                </RouterLink>
              </li>
            </ul>
          </div>

          <div v-for="group in navGroups" :key="group.title" :data-nav-group="group.title" class="mb-0.5">
            <button
              type="button"
              class="group/head flex w-full items-center gap-2 rounded-[12px] px-2.5 py-[6px] text-[12px] font-semibold transition-colors"
              :class="
                groupHasActive(group.items) && !isGroupOpenView(group.title)
                  ? 'text-ink-1'
                  : 'text-ink-1/85 hover:bg-nv-3 hover:text-ink-1'
              "
              @click="toggleGroup(group.title)"
            >
              <component :is="group.icon" class="h-4 w-4 shrink-0 text-accent/80" :stroke-width="1.9" />
              <span class="min-w-0 flex-1 truncate text-left">{{ group.title }}</span>
              <span
                v-if="groupHasActive(group.items) && !isGroupOpenView(group.title)"
                class="h-1.5 w-1.5 shrink-0 rounded-full bg-accent shadow-[0_0_8px_#0A84FF]"
              />
              <span class="shrink-0 rounded-full bg-nv-4 px-1.5 py-[1px] text-[12px] font-medium tabular-nums text-ink-3">{{ group.items.length }}</span>
              <ChevronDown
                class="h-3.5 w-3.5 shrink-0 text-ink-4 transition-transform duration-300"
                :class="isGroupOpenView(group.title) ? 'rotate-180' : ''"
              />
            </button>

            <ul v-show="isGroupOpenView(group.title)" class="ml-[19px] space-y-0.5 border-l border-nv-5 py-0.5 pl-2">
              <li v-for="item in group.items" :key="item.to">
                <RouterLink
                  :to="item.to"
                  class="nav-item group relative flex items-center gap-2.5 rounded-[12px] px-2.5 py-[7px] text-[12px]"
                  @click="onNavClick"
                  :class="
                    isActive(item.to)
                      ? 'nav-item--on font-medium text-ink-1'
                      : 'text-ink-2 hover:bg-nv-2 hover:text-ink-1'
                  "
                >
                  <component
                    :is="item.icon"
                    class="h-4 w-4 shrink-0"
                    :class="isActive(item.to) ? 'text-accent' : ''"
                    :stroke-width="1.8"
                  />
                  <span class="truncate">{{ item.label }}</span>
                </RouterLink>
              </li>
            </ul>
          </div>
        </template>

        <template v-else>
          <!-- 图标态：只保留 6 个分组入口 + 设置，点击后展开侧栏并定位到该组 -->
          <div v-for="group in navGroups" :key="group.title" :data-nav-group="group.title">
            <div class="mx-auto mb-2 mt-1 h-px w-6 bg-nv-4" />
            <button
              type="button"
              class="group relative mx-auto flex h-10 w-10 items-center justify-center rounded-[12px] transition-all duration-200"
              :class="
                groupHasActive(group.items)
                  ? 'bg-[linear-gradient(145deg,rgba(10,132,255,0.28),rgba(94,92,230,0.16))] text-accent'
                  : 'text-ink-3 hover:bg-nv-3 hover:text-ink-1'
              "
              :title="group.title"
              @click="toggleGroup(group.title)"
            >
              <span
                v-if="groupHasActive(group.items)"
                class="absolute -left-2 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-accent shadow-[0_0_10px_#0A84FF]"
              />
              <component :is="group.icon" class="h-[18px] w-[18px]" :stroke-width="1.9" />
            </button>
          </div>
          <div v-if="showSettings" class="mx-auto mb-2 mt-1 h-px w-6 bg-nv-4" />
          <RouterLink
            v-if="showSettings"
            :to="SETTINGS_ITEM.to"
            class="nav-item group relative mx-auto flex h-10 w-10 items-center justify-center rounded-[12px]"
            :class="
              isActive(SETTINGS_ITEM.to)
                ? 'nav-item--on text-accent'
                : 'text-ink-3 hover:bg-nv-3 hover:text-ink-1'
            "
            :title="SETTINGS_ITEM.label"
          >
            <component :is="SETTINGS_ITEM.icon" class="h-[18px] w-[18px]" :stroke-width="1.9" />
          </RouterLink>
        </template>
      </nav>

      <!-- 底部：当前账号 / 设置 / 折叠 / 退出
           折叠态宽度只有 76px，全部改竖排图标，避免头像和三个控件挤成一行被裁 -->
      <div class="hairline-t px-3 pt-2.5 pb-[calc(4px+env(safe-area-inset-bottom))]">
        <div v-if="collapsed" class="flex flex-col items-center gap-1">
          <button
            type="button"
            class="focus-ring grid h-9 w-9 place-items-center rounded-[12px] transition-colors hover:bg-nv-3"
            title="个人信息 / 改密码"
            aria-label="个人信息"
            @click="router.push('/profile')"
          >
            <GlassAvatar :name="accountName" :hue="myAvatarHue" :file-id="myAvatarFileId" :size="30" :ring="false" />
          </button>
          <RouterLink
            v-if="showSettings"
            :to="SETTINGS_ITEM.to"
            class="nav-item focus-ring grid h-9 w-9 place-items-center rounded-[12px]"
            :class="isActive(SETTINGS_ITEM.to) ? 'nav-item--on text-ink-1' : 'text-ink-3 hover:bg-nv-3 hover:text-ink-1'"
            :title="SETTINGS_ITEM.label"
          >
            <component :is="SETTINGS_ITEM.icon" class="h-[18px] w-[18px]" :stroke-width="1.9" />
          </RouterLink>
          <button
            type="button"
            class="focus-ring grid h-9 w-9 place-items-center rounded-[12px] text-ink-3 transition-colors hover:bg-risk/10 hover:text-risk"
            :title="`退出登录（${accountName}）`"
            aria-label="退出登录"
            @click="logoutOpen = true"
          >
            <LogOut class="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            class="focus-ring hidden h-9 w-9 place-items-center rounded-[12px] text-ink-3 transition-colors hover:bg-nv-4 hover:text-ink-1 lg:grid"
            title="展开侧边栏"
            aria-label="展开侧边栏"
            @click="app.toggleSidebar()"
          >
            <PanelLeftOpen class="h-[18px] w-[18px]" />
          </button>
        </div>

        <template v-else>
          <div
            class="flex cursor-pointer items-center gap-2 rounded-[12px] px-1 py-1 transition-colors hover:bg-nv-3"
            title="个人信息"
            @click="router.push('/profile')"
          >
            <GlassAvatar :name="accountName" :hue="myAvatarHue" :file-id="myAvatarFileId" :size="32" :ring="false" />
            <div class="min-w-0 flex-1 leading-tight">
              <p class="truncate text-[12px] text-ink-1">{{ accountName }}</p>
              <p class="truncate text-[12px] text-ink-3">{{ accountRole }}</p>
            </div>
            <ChevronRight class="h-3.5 w-3.5 shrink-0 text-ink-4" />
          </div>
          <RouterLink
            to="/profile"
            class="nav-item focus-ring mt-1 flex w-full items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-[12px] text-ink-2 hover:bg-nv-3 hover:text-ink-1"
            :class="isActive('/profile') ? 'nav-item--on text-ink-1' : ''"
            @click="onNavClick"
          >
            <UserRound class="h-4 w-4 shrink-0" />
            <span>个人信息 / 改密码</span>
          </RouterLink>
          <button
            type="button"
            class="focus-ring mt-1 flex w-full items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-[12px] text-ink-2 transition-colors hover:bg-risk/10 hover:text-risk"
            @click="logoutOpen = true"
          >
            <LogOut class="h-4 w-4 shrink-0" />
            <span>退出登录 / 切换账号</span>
          </button>

          <!-- 设置 + 折叠：只在展开态出现，折叠态在上面竖排里 -->
          <div class="mt-1 flex items-center gap-1">
            <RouterLink
              v-if="showSettings"
              :to="SETTINGS_ITEM.to"
              class="nav-item flex min-w-0 flex-1 items-center gap-2.5 rounded-[14px] px-2.5 py-2 text-[13px]"
              @click="onNavClick"
              :class="isActive(SETTINGS_ITEM.to) ? 'nav-item--on text-ink-1' : 'text-ink-2 hover:bg-nv-3 hover:text-ink-1'"
            >
              <component :is="SETTINGS_ITEM.icon" class="h-4.5 w-4.5 shrink-0" :stroke-width="1.9" />
              <span class="truncate">系统设置</span>
            </RouterLink>
            <button
              type="button"
              class="focus-ring hidden h-8 w-8 shrink-0 place-items-center rounded-[12px] text-ink-3 transition-colors hover:bg-nv-4 hover:text-ink-1 lg:grid"
              title="收起侧边栏"
              aria-label="收起侧边栏"
              @click="app.toggleSidebar()"
            >
              <PanelLeftClose class="h-4 w-4" />
            </button>
          </div>
        </template>
      </div>
    </div>

    <GlassModal
      :open="logoutOpen"
      title="退出登录"
      subtitle="退出后需要重新输入账号和密码；换人使用也走这里。"
      width="420px"
      @close="logoutOpen = false"
    >
      <p class="text-[13px] text-ink-2">
        当前账号：<b class="text-ink-1">{{ accountName }}</b>（{{ accountRole }}）
      </p>
      <template #footer>
        <GlassButton variant="ghost" :disabled="loggingOut" @click="logoutOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :disabled="loggingOut" @click="doLogout">
          {{ loggingOut ? '正在退出…' : '退出登录' }}
        </GlassButton>
      </template>
    </GlassModal>

    <!-- 编辑「我的常用」：勾选最多 6 个入口 -->
    <GlassModal
      :open="favOpen"
      title="编辑我的常用"
      :subtitle="`选 4–${MAX_FAVORITES} 个每天最常点的入口，抽屉顶部会先显示它们，其余功能仍在下面的分组里。`"
      width="520px"
      @close="favOpen = false"
    >
      <div class="grid max-h-[52vh] grid-cols-2 gap-1 overflow-y-auto overscroll-contain pr-1">
        <button
          v-for="it in favCandidates"
          :key="'pick-' + it.to"
          type="button"
          class="flex items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-[13px] transition-colors"
          :class="isFavorite(it.to) ? 'bg-accent/12 text-ink-1' : 'text-ink-2 hover:bg-nv-2'"
          @click="toggleFavorite(it.to)"
        >
          <component :is="it.icon" class="h-4 w-4 shrink-0" :class="isFavorite(it.to) ? 'text-accent' : 'text-ink-4'" :stroke-width="1.8" />
          <span class="min-w-0 flex-1 truncate">{{ it.label }}</span>
          <span v-if="isFavorite(it.to)" class="shrink-0 text-[11px] text-accent">已选</span>
        </button>
      </div>
      <p class="mt-2 text-[12px] text-ink-4">已选 {{ favCount }} / {{ MAX_FAVORITES }} · 选满后要先取消一个</p>
      <template #footer>
        <GlassButton variant="ghost" @click="resetFavorites()">恢复岗位默认</GlassButton>
        <GlassButton variant="primary" @click="favOpen = false">完成</GlassButton>
      </template>
    </GlassModal>
  </aside>
</template>
