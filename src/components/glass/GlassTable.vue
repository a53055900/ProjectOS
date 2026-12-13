<script setup lang="ts" generic="T extends Record<string, any>">
/**
 * 玻璃数据表格：桌面表格 / 移动端卡片列表自动切换
 * - 列排序（点击表头切换 asc/desc/无）、列显示开关（可持久化）
 * - 渐进式渲染：默认开启，首屏只渲染 chunkSize 行，滚动到底部哨兵再追加一批。
 *   行高完全自适应（不像固定行高虚拟滚动会把两行文本裁掉），但 DOM 数量随滚动增长，
 *   数据量大时首屏与交互明显更轻。
 * - 无障碍：表头排序用真实 button、th 带 scope、行可键盘 Enter 触发、表格可读名称
 */
import { computed, getCurrentInstance, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import GlassEmpty from './GlassEmpty.vue'
import GlassButton from './GlassButton.vue'
import { ChevronDown, ChevronUp, Settings2, X } from '@lucide/vue'

interface ColDef {
  key: string
  label: string
  width?: string
  align?: 'left' | 'right' | 'center'
  /** 排序依据：默认按 row[key]，可传取值函数（用于跨字段） */
  sortBy?: (row: T) => string | number
  sortType?: 'auto' | 'number' | 'string' | 'date'
  /** 默认隐藏的列（在列设置里可开启） */
  defaultHidden?: boolean
  /** 不可隐藏（列设置里始终显示） */
  required?: boolean
}

const props = withDefaults(
  defineProps<{
    columns: ColDef[]
    rows: T[]
    loading?: boolean
    emptyText?: string
    rowKey?: string | ((row: T) => string)
    hoverable?: boolean
    /** 持久化列显示 key：传入后会把隐藏列存到 localStorage */
    persistKey?: string
    /** 表格可读名称（屏幕阅读器）；不传则自动用页面 h1 标题 */
    label?: string
    /** 渐进渲染开关，默认开启；数据量极小可传 false */
    virtual?: boolean
    /** 每批渲染行数 */
    chunkSize?: number
    /** 服务端分页信息：传入后表格底部渲染分页条，且关闭渐进渲染（一页就是全部行） */
    paging?: { page: number; pageSize: number; total: number }
    /** 客户端分页：行数超过一页时在组件内切片并渲染分页条（排序仍对全量生效） */
    paginate?: boolean
    /** 客户端分页每页条数 */
    perPage?: number
  }>(),
  { emptyText: '暂无数据', hoverable: true, label: '', virtual: true, chunkSize: 60, paginate: false, perPage: 50 },
)

const emit = defineEmits<{
  rowClick: [row: T]
  'update:page': [page: number]
  'update:pageSize': [pageSize: number]
}>()

/* 无障碍名称：没显式传 label 时，用页面 h1（如「人员管理」）作为表格可读名称 */
const tableLabel = ref(props.label)
onMounted(() => {
  if (tableLabel.value) return
  const heading = document.querySelector('h1')?.textContent?.trim()
  if (heading) tableLabel.value = heading
})

const key = computed<(row: T) => string>(() => {
  const rk = props.rowKey
  if (typeof rk === 'function') return rk
  const field = rk ?? 'id'
  return (row: T) => String(row[field])
})

/* ----- 列显示 / 隐藏（持久化到 localStorage） ----- */
const hidden = ref<Set<string>>(new Set())
function loadPersisted() {
  // 先套用列定义里的默认隐藏（不依赖是否传了 persistKey，否则默认值会失效）
  hidden.value = new Set(props.columns.filter((c) => c.defaultHidden).map((c) => c.key))
  if (!props.persistKey) return
  try {
    const raw = localStorage.getItem(`wb:cols:${props.persistKey}`)
    if (raw) {
      const arr = JSON.parse(raw) as string[]
      hidden.value = new Set(arr)
    }
  } catch { /* ignore */ }
}
function savePersisted() {
  if (!props.persistKey) return
  try {
    localStorage.setItem(`wb:cols:${props.persistKey}`, JSON.stringify([...hidden.value]))
  } catch { /* ignore */ }
}
loadPersisted()
watch(() => props.persistKey, loadPersisted)
watch(hidden, savePersisted, { deep: true })

const visibleColumns = computed(() => props.columns.filter((c) => !hidden.value.has(c.key)))

/**
 * 表格最小宽度：优先用列定义里的 width 累加，没定义的一列按 122px 估。
 * 这样既不会把中文挤成竖排，也不会比容器宽出无谓的一条横向滚动条。
 */
/** 当前可见列的 key 列表：自定义 #row 里按它决定每个 td 是否渲染，避免列显隐后错位 */
const visibleKeys = computed(() => visibleColumns.value.map((c) => c.key))

const tableMinWidth = computed(() => {
  const total = visibleColumns.value.reduce((sum, c) => {
    const w = c.width ? Number.parseInt(String(c.width), 10) : NaN
    return sum + (Number.isFinite(w) ? w : 122)
  }, 0)
  return `${Math.max(880, total)}px`
})

const showColSettings = ref(false)
function toggleCol(k: string, required: boolean) {
  if (required) return
  const next = new Set(hidden.value)
  if (next.has(k)) next.delete(k)
  else next.add(k)
  hidden.value = next
}
function resetCols() {
  hidden.value = new Set(props.columns.filter((c) => c.defaultHidden).map((c) => c.key))
}

/* ----- 排序 ----- */
type SortDir = 'asc' | 'desc' | null
const sortKey = ref<string | null>(null)
const sortDir = ref<SortDir>(null)
function toggleSort(col: ColDef) {
  if (!canSort(col)) return
  if (sortKey.value !== col.key) {
    sortKey.value = col.key
    sortDir.value = 'asc'
  } else if (sortDir.value === 'asc') {
    sortDir.value = 'desc'
  } else {
    sortKey.value = null
    sortDir.value = null
  }
}
function canSort(col: ColDef) {
  return col.key !== '__actions'
}
function ariaSort(col: ColDef): 'ascending' | 'descending' | 'none' | undefined {
  if (!canSort(col)) return undefined
  if (sortKey.value !== col.key) return 'none'
  return sortDir.value === 'asc' ? 'ascending' : sortDir.value === 'desc' ? 'descending' : 'none'
}
function compareVal(a: unknown, b: unknown, type: ColDef['sortType']): number {
  const sa = a == null ? '' : a
  const sb = b == null ? '' : b
  if (type === 'number' || (type === 'auto' && typeof sa === 'number' && typeof sb === 'number')) {
    return (sa as number) - (sb as number)
  }
  if (type === 'date') {
    return new Date(sa as string).getTime() - new Date(sb as string).getTime()
  }
  return String(sa).localeCompare(String(sb), 'zh-CN', { numeric: true })
}
const sortedRows = computed(() => {
  if (!sortKey.value || !sortDir.value) return props.rows
  const col = props.columns.find((c) => c.key === sortKey.value)
  if (!col) return props.rows
  const getter = col.sortBy ?? ((r: T) => r[col.key])
  const sign = sortDir.value === 'asc' ? 1 : -1
  return [...props.rows].sort((a, b) => sign * compareVal(getter(a), getter(b), col.sortType))
})

/* ----- 渐进式渲染 ----- */
/** 服务端分页模式下，rows 本身就是一页数据，不再做渐进追加 */
const pagingActive = computed(() => Boolean(props.paging))
const totalPages = computed(() => {
  const p = props.paging
  if (!p) return 1
  return Math.max(1, Math.ceil(p.total / Math.max(1, p.pageSize)))
})
function goPage(next: number) {
  const p = props.paging
  if (!p) return
  const clamped = Math.min(totalPages.value, Math.max(1, next))
  if (clamped !== p.page) emit('update:page', clamped)
}
const PAGE_SIZES = [50, 100, 200]
const CLIENT_SIZES = [20, 50, 100]

/* ----- 客户端分页 ----- */
const clientPage = ref(1)
const clientPer = ref(props.perPage)
const clientPaging = computed(
  () => props.paginate && !props.paging && sortedRows.value.length > clientPer.value,
)
const clientPages = computed(() => Math.max(1, Math.ceil(sortedRows.value.length / Math.max(1, clientPer.value))))
const clientRows = computed(() => {
  if (!clientPaging.value) return null
  const start = (clientPage.value - 1) * clientPer.value
  return sortedRows.value.slice(start, start + clientPer.value)
})
function goClientPage(next: number) {
  clientPage.value = Math.min(clientPages.value, Math.max(1, next))
}
function setClientPer(v: number) {
  clientPer.value = Math.max(10, v)
  clientPage.value = 1
}

const shown = ref(props.virtual ? props.chunkSize : Number.MAX_SAFE_INTEGER)
const renderedRows = computed(() => (shown.value >= sortedRows.value.length ? sortedRows.value : sortedRows.value.slice(0, shown.value)))
/** 真正渲染的行：客户端分页优先，其次渐进追加 */
const viewRows = computed(() => clientRows.value ?? renderedRows.value)
const hasMore = computed(
  () => props.virtual && !pagingActive.value && !clientPaging.value && shown.value < sortedRows.value.length,
)
const remaining = computed(() => Math.max(0, sortedRows.value.length - shown.value))

const sentinels = ref<HTMLElement[]>([])
function registerSentinel(el: Element | null) {
  if (!el) return
  const node = el as HTMLElement
  if (!sentinels.value.includes(node)) sentinels.value.push(node)
}
function loadMore() {
  if (!hasMore.value) return
  shown.value = Math.min(sortedRows.value.length, shown.value + props.chunkSize)
}
let io: IntersectionObserver | null = null
onMounted(() => {
  if (typeof IntersectionObserver === 'undefined') {
    shown.value = Number.MAX_SAFE_INTEGER
    return
  }
  io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) loadMore()
    },
    { rootMargin: '400px 0px' },
  )
  sentinels.value.forEach((el) => io?.observe(el))
})
onBeforeUnmount(() => {
  io?.disconnect()
  io = null
})
watch(
  () => props.rows.length,
  () => {
    clientPage.value = 1
  },
)
watch(clientPages, (n) => {
  if (clientPage.value > n) clientPage.value = n
})
watch(
  () => props.rows,
  async () => {
    shown.value = props.virtual ? props.chunkSize : Number.MAX_SAFE_INTEGER
    await nextTick()
    sentinels.value.forEach((el) => io?.observe(el))
  },
)

/** 只有真正绑了 rowClick 的行才进 Tab 序列，避免无操作行抢焦点 */
const instance = getCurrentInstance()
const rowClickable = computed(() => Boolean(instance?.vnode.props?.onRowClick))

/** 行可点击时补键盘入口：Enter / Space 触发，与鼠标一致 */
function onRowKey(e: KeyboardEvent, row: T) {
  if (!rowClickable.value) return
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    emit('rowClick', row)
  }
}
</script>

<template>
  <div class="w-full">
    <!-- 工具条：列设置 -->
    <div class="relative mb-2 hidden items-center justify-end gap-2 md:flex">
      <button
        type="button"
        class="focus-ring touch-target inline-flex items-center gap-1 rounded-full border border-hairline bg-surface-2/60 px-2.5 py-1 text-[12px] text-ink-2 transition-colors hover:bg-surface-2"
        :aria-expanded="showColSettings"
        aria-label="设置表格显示列"
        @click="showColSettings = !showColSettings"
      >
        <Settings2 class="h-3.5 w-3.5" aria-hidden="true" />列设置
      </button>
      <div v-if="showColSettings" class="absolute z-30 mt-1.5 rounded-2xl border border-hairline bg-surface-1/95 p-3 shadow-float backdrop-blur-xl">
        <div class="mb-2 flex items-center justify-between">
          <span class="text-[12px] font-semibold text-ink-1">显示列</span>
          <button class="focus-ring touch-target text-ink-3 hover:text-ink-1" aria-label="关闭列设置" @click="showColSettings = false"><X class="h-3.5 w-3.5" aria-hidden="true" /></button>
        </div>
        <div class="grid min-w-[180px] gap-1.5">
          <label v-for="c in columns" :key="c.key" class="flex cursor-pointer items-center gap-2 text-[12.5px] text-ink-2">
            <input
              type="checkbox"
              :disabled="c.required"
              :checked="!hidden.has(c.key)"
              class="h-3.5 w-3.5 cursor-pointer accent-accent disabled:opacity-40"
              @change="toggleCol(c.key, !!c.required)"
            />
            <span :class="c.required ? 'text-ink-3' : ''">{{ c.label }}{{ c.required ? '（必）' : '' }}</span>
          </label>
        </div>
        <button
          type="button"
          class="focus-ring mt-2 w-full rounded-lg bg-surface-2 py-1 text-[12px] text-ink-2 hover:bg-surface-3"
          @click="resetCols"
        >重置默认</button>
      </div>
    </div>

    <!-- 桌面：表格 -->
    <div data-glass-table class="hidden overflow-x-auto rounded-[20px] border border-glass-line md:block">
      <table class="w-full border-collapse text-[13px]" :style="{ minWidth: tableMinWidth }" :aria-label="tableLabel || undefined" :aria-rowcount="sortedRows.length">
        <thead>
          <tr class="bg-nv-2/85 backdrop-blur-sm">
            <th
              v-for="c in visibleColumns"
              :key="c.key"
              scope="col"
              class="whitespace-nowrap border-b border-glass-line px-4 py-3 text-[12px] font-medium tracking-wide text-ink-3"
              :class="[c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left']"
              :aria-sort="ariaSort(c)"
              :style="{ width: c.width }"
            >
              <button
                v-if="canSort(c)"
                type="button"
                class="focus-ring -mx-1 inline-flex w-[calc(100%+0.5rem)] items-center gap-1 rounded-lg px-1 py-0.5 text-left hover:text-ink-1"
                :class="[c.align === 'right' ? 'justify-end' : c.align === 'center' ? 'justify-center' : 'justify-start']"
                :aria-label="`按${c.label}排序`"
                @click="toggleSort(c)"
              >
                {{ c.label }}
                <span class="inline-flex flex-col text-[10px] leading-none" aria-hidden="true">
                  <ChevronUp class="h-2.5 w-2.5" :class="sortKey === c.key && sortDir === 'asc' ? 'text-accent' : 'text-ink-3/50'" />
                  <ChevronDown class="h-2.5 w-2.5" :class="sortKey === c.key && sortDir === 'desc' ? 'text-accent' : 'text-ink-3/50'" />
                </span>
              </button>
              <span v-else class="inline-flex items-center gap-1">{{ c.label }}</span>
            </th>
          </tr>
        </thead>
        <tbody class="lg-stagger [&>tr:last-child]:border-b-0">
          <tr
            v-for="row in viewRows"
            :key="key(row)"
            class="hairline-t transition-colors"
            :class="hoverable ? 'cursor-pointer hover:bg-nv-2 focus-visible:bg-nv-2 focus-visible:outline-none' : ''"
            :tabindex="rowClickable ? 0 : undefined"
            @click="emit('rowClick', row)"
            @keydown="onRowKey($event, row)"
          >
            <slot name="row" :row="row" :visible-keys="visibleKeys">
              <td
                v-for="c in visibleColumns"
                :key="c.key"
                class="px-4 py-3 text-ink-2"
                :class="c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left'"
              >
                {{ row[c.key] }}
              </td>
            </slot>
          </tr>
          <tr v-if="!loading && !sortedRows.length">
            <td :colspan="visibleColumns.length" class="px-4 py-8 text-center text-ink-3">
              <GlassEmpty :compact="true" :text="emptyText" />
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="clientPaging" class="hairline-t flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <span class="text-[12px] text-ink-3">
          共 <strong class="text-ink-1">{{ sortedRows.length }}</strong> 条 · 第 {{ clientPage }} / {{ clientPages }} 页
          <span class="ml-1 text-ink-4">（已按当前排序分页）</span>
        </span>
        <div class="flex items-center gap-1.5">
          <select
            class="focus-ring rounded-lg border border-black/10 bg-bg-raise px-1.5 py-1 text-[12px] text-ink-2"
            :value="clientPer"
            aria-label="每页显示条数"
            @change="setClientPer(Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="size in CLIENT_SIZES" :key="size" :value="size">{{ size }} 条/页</option>
          </select>
          <GlassButton size="xs" :disabled="clientPage <= 1" @click="goClientPage(clientPage - 1)">上一页</GlassButton>
          <GlassButton size="xs" :disabled="clientPage >= clientPages" @click="goClientPage(clientPage + 1)">下一页</GlassButton>
        </div>
      </div>
      <div v-if="paging" class="hairline-t flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <span class="text-[12px] text-ink-3">
          共 <strong class="text-ink-1">{{ paging.total }}</strong> 条 · 第 {{ paging.page }} / {{ totalPages }} 页
        </span>
        <div class="flex items-center gap-1.5">
          <select
            class="focus-ring rounded-lg border border-hairline bg-surface-1 px-1.5 py-1 text-[12px] text-ink-2"
            :value="paging.pageSize"
            aria-label="每页显示条数"
            @change="emit('update:pageSize', Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="size in PAGE_SIZES" :key="size" :value="size">{{ size }} 条/页</option>
          </select>
          <GlassButton size="xs" :disabled="paging.page <= 1" @click="goPage(paging.page - 1)">上一页</GlassButton>
          <GlassButton size="xs" :disabled="paging.page >= totalPages" @click="goPage(paging.page + 1)">下一页</GlassButton>
        </div>
      </div>
      <div v-if="hasMore" :ref="(el) => registerSentinel(el as Element | null)" class="px-4 py-3">
        <button type="button" class="focus-ring w-full text-[12px] text-ink-3 hover:text-ink-1" @click="loadMore">
          继续加载（还有 {{ remaining }} 条）
        </button>
      </div>
    </div>

    <!-- 移动端：卡片列表 -->
    <div class="lg-stagger space-y-2 md:hidden">
      <slot name="card" v-for="row in viewRows" :key="key(row)" :row="row">
        <button
          type="button"
          class="focus-ring block w-full rounded-2xl border border-hairline bg-surface-1 p-3 text-left"
          @click="emit('rowClick', row)"
        >
          <div v-for="c in visibleColumns" :key="c.key" class="flex justify-between gap-2 py-0.5 text-[12.5px]">
            <span class="text-ink-3">{{ c.label }}</span>
            <span class="text-ink-1">{{ row[c.key] }}</span>
          </div>
        </button>
      </slot>
      <GlassEmpty v-if="!loading && !sortedRows.length" :compact="true" :text="emptyText" />
      <div v-if="clientPaging" class="flex items-center justify-between rounded-2xl border border-black/5 bg-bg-raise px-3 py-2 dark:border-white/10">
        <span class="text-[12px] text-ink-3">共 {{ sortedRows.length }} 条 · {{ clientPage }}/{{ clientPages }} 页</span>
        <div class="flex items-center gap-1.5">
          <GlassButton size="xs" :disabled="clientPage <= 1" @click="goClientPage(clientPage - 1)">上一页</GlassButton>
          <GlassButton size="xs" :disabled="clientPage >= clientPages" @click="goClientPage(clientPage + 1)">下一页</GlassButton>
        </div>
      </div>
      <div v-if="paging" class="flex items-center justify-between rounded-2xl border border-hairline bg-surface-1 px-3 py-2">
        <span class="text-[12px] text-ink-3">共 {{ paging.total }} 条 · {{ paging.page }}/{{ totalPages }}</span>
        <div class="flex items-center gap-1.5">
          <GlassButton size="xs" :disabled="paging.page <= 1" @click="goPage(paging.page - 1)">上一页</GlassButton>
          <GlassButton size="xs" :disabled="paging.page >= totalPages" @click="goPage(paging.page + 1)">下一页</GlassButton>
        </div>
      </div>
      <div v-if="hasMore" :ref="(el) => registerSentinel(el as Element | null)">
        <button type="button" class="focus-ring w-full rounded-2xl border border-hairline bg-surface-1 py-2.5 text-[12px] text-ink-3" @click="loadMore">
          继续加载（还有 {{ remaining }} 条）
        </button>
      </div>
    </div>
  </div>
</template>