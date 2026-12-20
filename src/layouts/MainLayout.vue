<script setup lang="ts">
import OfflineBanner from '@/components/OfflineBanner.vue'
/**
 * 主布局
 * 桌面：Sidebar + Main（页面内可再分 Detail Panel）
 * 平板：Sidebar 抽屉化
 * 手机：底部浮动导航
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useRoute } from 'vue-router'
import AppSidebar from '@/components/layout/AppSidebar.vue'
import TopBar from '@/components/layout/TopBar.vue'
import MobileTabBar from '@/components/layout/MobileTabBar.vue'
import GlobalSearch from '@/components/layout/GlobalSearch.vue'
import QuickAddSheet from '@/components/layout/QuickAddSheet.vue'
import GlassToastHost from '@/components/glass/GlassToastHost.vue'
import ConfirmHost from '@/components/common/ConfirmHost.vue'
import QuickDock from '@/components/overlay/QuickDock.vue'
import DataFailBanner from '@/components/common/DataFailBanner.vue'
import { useAppStore } from '@/stores/app'
import { dashboardService } from '@/services/dashboardService'
import { useTheme } from '@/composables/useTheme'
import { useToast } from '@/composables/useToast'
import { useTodoDone } from '@/composables/useTodoDone'
import { connectionState } from '@/data/connection'

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const { err: toastErr } = useToast()

const { doneMap } = useTodoDone()
const todoList = ref<Awaited<ReturnType<typeof dashboardService.todos>>>([])
/* 角标＝未处理条数：已标记处理的要从这里扣掉，否则和待办中心对不上 */
const undoneCount = computed(() => todoList.value.filter((t) => !doneMap.value[t.id]).length)
const connectionLabel = computed(() => ({ online: '服务器已连接', degraded: '服务器响应较慢', offline: '服务器连接中断' }[connectionState.value]))
const quickAddOpen = ref(false)
const searchOpen = computed({
  get: () => app.searchOpen,
  set: (v: boolean) => app.openSearch(v),
})

async function loadTodos() {
  todoList.value = await dashboardService.todos()
}

const initError = ref(false)
async function initialize() {
  initError.value = false
  try {
    await app.init()
  } catch (e) {
    initError.value = true
    toastErr('数据初始化失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

onMounted(async () => {
  await initialize()
  useTheme()
  await loadTodos()
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      app.openSearch(true)
      return
    }
    /* 单键 / 唤起命令面板：只在非输入态生效，避免打字时被抢焦点 */
    if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const el = e.target as HTMLElement | null
      const tag = el?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || el?.isContentEditable) return
      e.preventDefault()
      app.openSearch(true)
    }
  })
})

watch(() => route.fullPath, loadTodos)

/* ---------------- 边缘右滑返回（移动端视差） ---------------- */
const edgeX = ref(0)
const edgeActive = ref(false)
let edgeStart = 0
let edgeStartT = 0

function edgeTouchStart(e: TouchEvent) {
  if (window.innerWidth >= 1024) return
  const x = e.touches[0]?.clientX ?? 999
  if (x > 24) return
  edgeStart = x
  edgeStartT = performance.now()
  edgeActive.value = true
  edgeX.value = 0
}
function edgeTouchMove(e: TouchEvent) {
  if (!edgeActive.value) return
  const x = e.touches[0]?.clientX ?? edgeStart
  edgeX.value = Math.max(0, Math.min(window.innerWidth * 0.7, x - edgeStart))
}
function edgeTouchEnd() {
  if (!edgeActive.value) return
  const speed = edgeX.value / Math.max(1, performance.now() - edgeStartT)
  edgeActive.value = false
  if (edgeX.value > 96 || speed > 0.5) {
    edgeX.value = window.innerWidth
    window.setTimeout(() => {
      router.back()
      edgeX.value = 0
    }, 180)
  } else {
    edgeX.value = 0
  }
}

/* ---------------- 液态玻璃：光斑跟随指针 ---------------- */
let specRaf = 0
let specEl: HTMLElement | null = null
function onPointerMove(e: PointerEvent) {
  if (e.pointerType === 'touch') return
  const t = e.target as HTMLElement | null
  const el = t?.closest?.('.glass') as HTMLElement | null
  if (!el) return
  specEl = el
  const { clientX, clientY } = e
  if (specRaf) return
  specRaf = requestAnimationFrame(() => {
    specRaf = 0
    const node = specEl
    if (!node) return
    const r = node.getBoundingClientRect()
    node.style.setProperty('--mx', `${Math.round(clientX - r.left)}px`)
    node.style.setProperty('--my', `${Math.round(clientY - r.top)}px`)
  })
}

/* ---------------- 弹性下拉刷新 ---------------- */
const mainEl = ref<HTMLElement | null>(null)
const ptrY = ref(0)
const ptrLoading = ref(false)
const ptrDragging = ref(false)
let startY = 0
let pulling = false
const THRESHOLD = 62

let startT = 0

function ptrStart(e: TouchEvent) {
  const el = mainEl.value
  if (!el || el.scrollTop > 0 || ptrLoading.value) return
  startY = e.touches[0]?.clientY ?? 0
  startT = performance.now()
  pulling = true
  ptrDragging.value = true
}

function ptrMove(e: TouchEvent) {
  if (!pulling) return
  const dy = (e.touches[0]?.clientY ?? 0) - startY
  if (dy <= 0) {
    ptrY.value = 0
    return
  }
  // 阻尼：越拉越沉
  ptrY.value = Math.min(96, dy * 0.55)
  if (ptrY.value > 6 && mainEl.value) mainEl.value.scrollTop = 0
}

function ptrEnd() {
  if (!pulling) return
  pulling = false
  ptrDragging.value = false
  if (ptrY.value >= THRESHOLD) {
    /* 误触/惯性保护：手势太短直接忽略（iOS 顶部回弹会被当成下拉） */
    if (performance.now() - startT < 160) {
      ptrY.value = 0
      return
    }
    /* 冷却：4 秒内只允许一次整页重载，避免手机端连环刷新 */
    let last = 0
    try { last = Number(sessionStorage.getItem('projectos.ptr.at') || 0) } catch { /* 隐私模式 */ }
    if (Date.now() - last < 4000) {
      ptrY.value = 0
      return
    }
    try { sessionStorage.setItem('projectos.ptr.at', String(Date.now())) } catch { /* 隐私模式 */ }
    ptrLoading.value = true
    ptrY.value = THRESHOLD
    window.setTimeout(() => {
      // 重新拉一遍当前页数据：整页重载最稳，静态资源走缓存
      location.reload()
    }, 260)
  } else {
    ptrY.value = 0
  }
}
</script>

<template>
  <div
    class="app-shell relative h-full w-full overflow-hidden bg-transparent"
    :style="{
      transform: edgeX ? `translateX(${edgeX * 0.35}px)` : undefined,
      transition: edgeActive ? 'none' : 'transform 340ms var(--spring)',
    }"
    @pointermove.passive="onPointerMove"
    @touchstart.passive="edgeTouchStart"
    @touchmove.passive="edgeTouchMove"
    @touchend.passive="edgeTouchEnd"
  >
    <!-- 键盘用户跳转链接：Tab 第一次按下即可跳过导航直达内容 -->
    <a href="#main-content" class="skip-link">跳到主内容</a>

    <!-- 整页玻璃托盘：顶栏一级导航 + 左侧二级菜单 + 内容区 -->
    <div class="app-frame flex h-full flex-col rounded-none p-0 sm:m-3 sm:h-[calc(100%-1.5rem)] sm:rounded-[24px]">
      <TopBar :todo-count="undoneCount" @quick-add="quickAddOpen = true" />

      <div class="flex min-h-0 flex-1">
        <!-- 桌面：只显示当前一级下的二级菜单 -->
        <div class="hidden shrink-0 border-r border-glass-line/70 px-2 py-2 lg:block">
          <AppSidebar variant="section" />
        </div>

        <!-- 主区 -->
        <div class="flex min-w-0 flex-1 flex-col">
          <OfflineBanner />
          <!-- 正常在线时不占位：页面上只留一条干净的壁纸，所有页面观感一致 -->
          <div
            v-if="connectionState !== 'online'"
            class="mx-3 flex items-center gap-2 rounded-full px-3 py-1 text-[12px]"
            :class="connectionState === 'degraded' ? 'bg-warn/12 text-warn' : 'bg-risk/12 text-risk'"
          >
            <span class="h-1.5 w-1.5 rounded-full" :class="connectionState === 'degraded' ? 'bg-warn' : 'bg-risk'" />
            {{ connectionLabel }}
            <button type="button" class="ml-auto underline underline-offset-2" @click="initialize">重新连接</button>
          </div>
          <main
            id="main-content"
            tabindex="-1"
            ref="mainEl"
            class="scroll-thin relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-[calc(var(--tabbar-h)+2rem+env(safe-area-inset-bottom))] lg:pb-1"
            @touchstart.passive="ptrStart"
            @touchmove.passive="ptrMove"
            @touchend.passive="ptrEnd"
            @touchcancel.passive="ptrEnd"
          >
            <!-- 下拉刷新指示器 -->
            <div
              v-if="ptrY > 0 || ptrLoading"
              class="ptr-indicator"
              :style="{
                transform: `translateY(${Math.min(ptrY, 64)}px) scale(${ptrLoading ? 1 : Math.min(1, ptrY / 56)})`,
                opacity: ptrLoading ? 1 : Math.min(1, ptrY / 40),
                transition: ptrDragging ? 'none' : 'transform 420ms var(--spring), opacity 240ms var(--ease-out)',
              }"
            >
              <svg
                class="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                :style="{
                  transform: `rotate(${ptrLoading ? 0 : ptrY * 3}deg)`,
                  animation: ptrLoading ? 'm-spin 0.8s linear infinite' : undefined,
                }"
              >
                <path d="M21 12a9 9 0 1 1-2.6-6.4" />
                <path d="M21 3v6h-6" />
              </svg>
            </div>
            <!-- 业务页在 setup 中读取当前项目，须等项目和个人选择恢复后再挂载。 -->
            <div v-if="!app.ready" class="p-6 text-center text-sm text-ink-2" role="status">
              <template v-if="initError">
                项目未加载，请检查网络连接。
                <button class="ml-2 min-h-11 text-accent" @click="initialize">重新加载</button>
              </template>
              <span v-else>正在加载项目…</span>
            </div>
            <RouterView v-else v-slot="{ Component }">
              <Transition name="page" mode="out-in">
                <component :is="Component" />
              </Transition>
            </RouterView>
          </main>
        </div>
      </div>
    </div>

    <!-- 平板 / 移动抽屉：这里用完整菜单 -->
    <Transition name="v-fade">
      <div v-if="app.sidebarOpen" class="fixed inset-0 z-[90] lg:hidden">
        <div class="absolute inset-0 bg-black/55 backdrop-blur-[3px]" @click="app.toggleMobileSidebar(false)" />
        <div class="anim-pop absolute left-2 top-2 bottom-2">
          <AppSidebar variant="full" />
        </div>
      </div>
    </Transition>

    <!-- 右滑返回时左侧渐显的遮罩 -->
    <div
      v-if="edgeX > 0"
      class="pointer-events-none fixed inset-y-0 left-0 z-[70] w-full bg-black"
      :style="{ opacity: Math.min(0.35, (edgeX / 320) * 0.35), transition: edgeActive ? 'none' : 'opacity 260ms var(--ease-out)' }"
    />
    <MobileTabBar />
    <GlobalSearch :open="searchOpen" @close="app.openSearch(false)" />
    <QuickAddSheet :open="quickAddOpen" @close="quickAddOpen = false" />
    <DataFailBanner />
    <QuickDock />
    <GlassToastHost />
    <ConfirmHost />
  </div>
</template>
