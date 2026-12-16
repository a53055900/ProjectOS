<script setup lang="ts">
/** 待办中心：聚合系统待办，按优先级筛选、可跳转处理 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { useToast } from '@/composables/useToast'
import { dashboardService } from '@/services/dashboardService'
import { useTodoDone } from '@/composables/useTodoDone'
import { PRIORITY, labelOf, type Option } from '@/constants'
import type { Priority, TodoItem, TodoKind } from '@/models'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Package,
  Wrench,
  ArrowRight,
} from '@lucide/vue'

const router = useRouter()
const { ok } = useToast()

const todos = ref<TodoItem[]>([])
const loading = ref(true)
const filter = ref<'all' | Priority | 'done'>('all')

/**
 * 已处理：待办本身是「聚合视图」，处理后原始事项可能还在（如未结案的问题），
 * 因此把「已处理」记在本地（服务器不可用时也不会丢），点进已处理列表能跳回原页面。
 * 这份状态与顶部铃铛、角标共用，避免三处口径不一致。
 */
const { doneMap, markDone: markDoneId, undoDone: undoDoneId, prune } = useTodoDone()

function markDone(t: TodoItem, e?: Event) {
  e?.stopPropagation()
  markDoneId(t.id)
  ok('已处理')
}
function undoDone(t: TodoItem, e?: Event) {
  e?.stopPropagation()
  undoDoneId(t.id)
  ok('已恢复为待办')
}
const PRI_TONE = { high: 'risk', medium: 'warn', low: 'idle' } as const
const KIND_ICON: Record<TodoKind, any> = {
  projectDelay: AlertTriangle,
  taskDue: Clock,
  issueOpen: AlertTriangle,
  reportMissing: FileText,
  stockLow: Package,
  toolOverdue: Wrench,
  acceptancePending: CheckCircle2,
  delayPending: Clock,
}

const undone = computed(() => todos.value.filter((t) => !doneMap.value[t.id]))
const doneList = computed(() => todos.value.filter((t) => doneMap.value[t.id]))

const counts = computed(() => ({
  total: undone.value.length,
  high: undone.value.filter((t) => t.priority === 'high').length,
  medium: undone.value.filter((t) => t.priority === 'medium').length,
  low: undone.value.filter((t) => t.priority === 'low').length,
  done: doneList.value.length,
}))

/** KPI 副文案：用真实占比，别让四张卡都挂一个「—」 */
function pctOf(n: number) {
  const base = counts.value.total + counts.value.done
  return base > 0 ? Math.round((n / base) * 100) : 0
}

const tabs = computed(() => [
  { value: 'all', label: '全部', badge: counts.value.total },
  { value: 'high', label: '高', badge: counts.value.high },
  { value: 'medium', label: '中', badge: counts.value.medium },
  { value: 'low', label: '低', badge: counts.value.low },
  { value: 'done', label: '已处理', badge: counts.value.done },
])

const filtered = computed(() => {
  if (filter.value === 'done') return doneList.value
  const base = undone.value
  return filter.value === 'all' ? base : base.filter((t) => t.priority === filter.value)
})

onMounted(async () => {
  todos.value = await dashboardService.todos()
  prune(todos.value.map((t) => t.id))
  loading.value = false
})

/* ---------------- 卡片堆叠（逐条处理） ---------------- */
const mode = ref<'list' | 'deck'>('list')
const deckIndex = ref(0)
const drag = ref({ x: 0, active: false })
let dragStart = 0

const deckList = computed(() => undone.value.slice(deckIndex.value, deckIndex.value + 3))
const deckTop = computed(() => deckList.value[0])

function deckDown(e: PointerEvent) {
  drag.value = { x: 0, active: true }
  dragStart = e.clientX
  ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
}
function deckMove(e: PointerEvent) {
  if (!drag.value.active) return
  drag.value = { x: e.clientX - dragStart, active: true }
}
function deckUp() {
  if (!drag.value.active) return
  const x = drag.value.x
  drag.value = { x: 0, active: false }
  if (Math.abs(x) > 110) {
    const t = deckTop.value
    if (t && x > 0) markDone(t)
    deckIndex.value += 1
    if (deckIndex.value >= undone.value.length) deckIndex.value = 0
  }
}

/* ---------------- 左滑删除 + 撤销条 ---------------- */
const swipe = ref<{ id: string; dx: number; dragging: boolean }>({ id: '', dx: 0, dragging: false })
const undoBar = ref<{ item: TodoItem; at: number } | null>(null)
let undoTimer = 0
let startX = 0

function swStart(t: TodoItem, e: PointerEvent) {
  if (filter.value === 'done') return
  swipe.value = { id: t.id, dx: 0, dragging: true }
  startX = e.clientX
  ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
}
function swMove(e: PointerEvent) {
  if (!swipe.value.dragging) return
  const dx = Math.min(0, e.clientX - startX)
  swipe.value = { ...swipe.value, dx }
}
function swEnd(t: TodoItem, e: PointerEvent) {
  if (!swipe.value.dragging) return
  const dx = swipe.value.dx
  const width = (e.currentTarget as HTMLElement).offsetWidth || 320
  swipe.value = { id: '', dx: 0, dragging: false }
  if (dx < -width * 0.45) {
    markDone(t)
    undoBar.value = { item: t, at: Date.now() }
    window.clearTimeout(undoTimer)
    undoTimer = window.setTimeout(() => (undoBar.value = null), 5000)
  }
}
function undoLast() {
  if (!undoBar.value) return
  undoDone(undoBar.value.item)
  undoBar.value = null
  window.clearTimeout(undoTimer)
}

function go(t: TodoItem) {
  if (t.route) router.push(t.route)
  else ok('该待办暂无关联页面')
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="待办中心" subtitle="系统自动聚合的待处理事项" />

    <!-- 加载中用骨架占位：旧版直接渲染 4 个 0，看上去像"待办被清空了" -->
    <section v-if="loading" class="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true" aria-label="正在加载待办">
      <GlassCard v-for="i in 4" :key="i" padding="md">
        <GlassSkeleton :lines="2" :height="16" />
      </GlassCard>
    </section>
    <section v-else class="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <GlassStat label="待办总数" :value="counts.total" unit="项" tone="accent" :hint="counts.done ? `另有 ${counts.done} 项已处理` : '全部待处理'" />
      <GlassStat label="高优先级" :value="counts.high" unit="项" tone="risk" :hint="counts.high ? `占全部 ${pctOf(counts.high)}%` : '暂无逾期项'" />
      <GlassStat label="中优先级" :value="counts.medium" unit="项" tone="warn" :hint="counts.medium ? `占全部 ${pctOf(counts.medium)}%` : '本周无临期项'" />
      <GlassStat label="低优先级" :value="counts.low" unit="项" tone="idle" :hint="counts.low ? `占全部 ${pctOf(counts.low)}%` : '无排期项'" />
    </section>

    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2">
        <div class="min-w-0 flex-1 basis-[220px]"><GlassSegmented v-model="filter" :options="tabs" size="sm" /></div>
        <button
          type="button"
          class="focus-ring ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-nv-2 px-2.5 py-1.5 text-[12px] text-ink-3 transition-colors hover:text-ink-1 sm:px-3"
          :aria-label="mode === 'list' ? '切换到卡片模式' : '切换到列表模式'"
          @click="mode = mode === 'list' ? 'deck' : 'list'"
        >
          <span class="sm:hidden">{{ mode === 'list' ? '卡片' : '列表' }}</span>
          <span class="hidden sm:inline">{{ mode === 'list' ? '卡片模式' : '列表模式' }}</span>
        </button>
      </div>
    </GlassCard>

    <GlassCard v-if="loading" padding="md" class="mb-3">
      <GlassSkeleton :lines="5" :height="18" />
    </GlassCard>

    <!-- 卡片堆叠：右滑处理、左滑跳过 -->
    <div v-if="mode === 'deck'" class="mb-3">
      <GlassEmpty v-if="!deckTop" text="没有待办卡片了" hint="切换回列表模式可查看已处理记录" />
      <div v-else class="relative mx-auto h-[236px] w-full max-w-[520px]">
        <div
          v-for="(t, i) in deckList"
          :key="t.id"
          class="absolute inset-x-0 top-0 rounded-[20px] border border-glass-line p-4 shadow-[0_24px_60px_-30px_rgba(0,0,0,0.8)]"
          :style="{
            transform: i === 0
              ? `translate(${drag.x}px, 0) rotate(${drag.x * 0.05}deg)`
              : `translateY(${i * 10}px) scale(${1 - i * 0.05})`,
            transition: i === 0 && drag.active ? 'none' : 'transform 420ms var(--spring)',
            zIndex: 10 - i,
            opacity: i === 0 ? 1 : 0.6,
            backgroundColor: 'var(--dropdown-bg)',
            touchAction: 'pan-y',
            cursor: i === 0 ? 'grab' : 'default',
          }"
          @pointerdown="i === 0 && deckDown($event)"
          @pointermove="i === 0 && deckMove($event)"
          @pointerup="i === 0 && deckUp()"
          @pointercancel="drag = { x: 0, active: false }"
        >
          <div class="flex items-center gap-2">
            <GlassBadge :label="labelOf(PRIORITY, t.priority)" :tone="PRI_TONE[t.priority]" size="xs" />
            <span class="text-[12px] text-ink-4">右滑处理 · 左滑跳过</span>
          </div>
          <p class="mt-2 text-[15px] font-medium text-ink-1">{{ t.title }}</p>
          <p class="mt-1 text-[12.5px] leading-relaxed text-ink-3">{{ t.desc }}</p>
          <div class="mt-3 flex items-center gap-2">
            <GlassButton size="sm" variant="secondary" @click="markDone(t); deckIndex += 1">标记已处理</GlassButton>
            <GlassButton size="sm" variant="ghost" @click="go(t)">去处理</GlassButton>
          </div>
        </div>
      </div>
    </div>

    <!-- 空态分三种：真空、已全部处理、筛选后为空，避免「明明铃铛有数、这里说没有」 -->
    <GlassEmpty
      v-if="!filtered.length && !loading"
      :text="filter === 'done' ? '暂无已处理记录'
        : counts.total === 0 && counts.done > 0 ? `当前 ${counts.done} 条待办都已处理`
        : filter === 'all' ? '恭喜，没有待办事项' : '这个优先级下暂无待办'"
      :hint="filter === 'done'
        ? '处理完成的待办会保留在这里，可点击跳回对应项目'
        : counts.total === 0 && counts.done > 0 ? '在「已处理」页签里可以一键恢复为待办' : '项目运行良好'"
    >
      <GlassButton v-if="counts.done > 0 && filter !== 'done'" variant="ghost" size="sm" @click="filter = 'done'">
        查看已处理（{{ counts.done }}）
      </GlassButton>
    </GlassEmpty>

    <GlassCard v-else-if="mode === 'list'" padding="sm">
    <div class="grid gap-1.5">
      <div
        v-for="t in filtered"
        :key="t.id"
        class="swipe-row rounded-[14px]"
        @pointerdown="swStart(t, $event)"
        @pointermove="swMove"
        @pointerup="swEnd(t, $event)"
        @pointercancel="swipe = { id: '', dx: 0, dragging: false }"
      >
        <div
          class="swipe-bg rounded-[14px] pr-4 text-[12px] font-medium"
          :style="{ opacity: swipe.id === t.id && swipe.dragging ? 1 : 0 }"
        >松手标记已处理</div>
        <div
        role="button"
        tabindex="0"
        class="focus-ring relative flex w-full cursor-pointer items-start gap-2.5 rounded-[14px] bg-nv-1 p-3 text-left transition-colors hover:bg-nv-3 sm:gap-3"
        :style="{
          transform: swipe.id === t.id ? `translateX(${swipe.dx}px)` : 'translateX(0)',
          transition: swipe.id === t.id && swipe.dragging ? 'none' : 'transform 380ms var(--spring)',
          touchAction: 'pan-y',
        }"
        @click="swipe.dx < -4 ? null : go(t)"
        @keydown.enter.prevent="go(t)"
        @keydown.space.prevent="go(t)"
      >
        <span class="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-[12px] bg-nv-2">
          <component :is="KIND_ICON[t.kind]" class="h-4 w-4" :style="{ color: PRIORITY.find((p: Option<Priority>) => p.value === t.priority)?.color }" :stroke-width="2" />
        </span>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <p class="line-clamp-2 text-[13.5px] font-medium leading-snug text-ink-1 sm:line-clamp-1">{{ t.title }}</p>
            <GlassBadge :label="labelOf(PRIORITY, t.priority)" :tone="PRI_TONE[t.priority]" size="xs" />
          </div>
          <p class="mt-0.5 line-clamp-1 text-[12px] text-ink-3">{{ t.desc }}</p>
        </div>
        <span class="mt-0.5 flex shrink-0 items-center gap-1">
          <button
            v-if="filter !== 'done'"
            type="button"
            class="focus-ring inline-flex items-center gap-1 rounded-full bg-nv-2 px-2 py-1 text-[12px] text-ink-3 transition-colors hover:bg-ok/15 hover:text-ok"
            :aria-label="`标记已处理：${t.title}`"
            @click="markDone(t, $event)"
          >
            <CheckCircle2 class="h-3.5 w-3.5 sm:hidden" />
            <span class="hidden sm:inline">标记已处理</span>
          </button>
          <button
            v-else
            type="button"
            class="focus-ring rounded-full bg-nv-2 px-2 py-1 text-[12px] text-ink-3 transition-colors hover:bg-accent/15 hover:text-accent"
            :aria-label="`恢复为待办：${t.title}`"
            @click="undoDone(t, $event)"
          >恢复</button>
          <ArrowRight class="hidden h-4 w-4 text-ink-4 sm:block" />
        </span>
        </div>
      </div>
    </div>
    </GlassCard>

    <!-- 撤销条：5 秒后自动消失 -->
    <Transition name="m-swap">
      <div
        v-if="undoBar"
        class="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 z-[120] flex w-[min(92vw,420px)] -translate-x-1/2 items-center gap-3 rounded-[16px] bg-[var(--dropdown-bg)] px-4 py-3 text-[12.5px] text-ink-1 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)] lg:bottom-6"
      >
        <CheckCircle2 class="h-4 w-4 shrink-0 text-ok" />
        <span class="min-w-0 flex-1 truncate">已处理：{{ undoBar.item.title }}</span>
        <button type="button" class="shrink-0 font-medium text-accent" @click="undoLast">撤销</button>
      </div>
    </Transition>
  </div>
</template>
