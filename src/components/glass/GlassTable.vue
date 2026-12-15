<script setup lang="ts" generic="T extends Record<string, any>">
/**
 * 玻璃数据表格：桌面表格 / 移动端卡片列表自动切换
 * P2-5：列排序（点击表头切换 asc/desc/无）、列显示开关
 */
import { computed, ref, watch } from 'vue'
import GlassEmpty from './GlassEmpty.vue'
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
  }>(),
  { emptyText: '暂无数据', hoverable: true },
)

const emit = defineEmits<{ rowClick: [row: T] }>()

const key = computed<(row: T) => string>(() => {
  const rk = props.rowKey
  if (typeof rk === 'function') return rk
  const field = rk ?? 'id'
  return (row: T) => String(row[field])
})

/* ----- 列显示 / 隐藏（持久化到 localStorage） ----- */
const hidden = ref<Set<string>>(new Set())
function loadPersisted() {
  if (!props.persistKey) return
  try {
    const raw = localStorage.getItem(`wb:cols:${props.persistKey}`)
    if (raw) {
      const arr = JSON.parse(raw) as string[]
      hidden.value = new Set(arr)
      return
    }
  } catch { /* ignore */ }
  hidden.value = new Set(props.columns.filter((c) => c.defaultHidden).map((c) => c.key))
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
const hasHidden = computed(() => props.columns.some((c) => c.required || !hidden.value.has(c.key)) && props.columns.length > visibleColumns.value.length)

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
</script>

<template>
  <div class="w-full">
    <!-- 工具条：列设置 -->
    <div v-if="hasHidden || true" class="mb-2 flex items-center justify-end gap-2">
      <button
        type="button"
        class="inline-flex items-center gap-1 rounded-full border border-hairline bg-surface-2/60 px-2.5 py-1 text-[11.5px] text-ink-2 transition-colors hover:bg-surface-2"
        @click="showColSettings = !showColSettings"
      >
        <Settings2 class="h-3.5 w-3.5" />列设置
      </button>
      <div v-if="showColSettings" class="absolute z-30 mt-1.5 rounded-2xl border border-hairline bg-surface-1/95 p-3 shadow-float backdrop-blur-xl">
        <div class="mb-2 flex items-center justify-between">
          <span class="text-[12px] font-semibold text-ink-1">显示列</span>
          <button class="text-ink-3 hover:text-ink-1" @click="showColSettings = false"><X class="h-3.5 w-3.5" /></button>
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
          class="mt-2 w-full rounded-lg bg-surface-2 py-1 text-[11.5px] text-ink-2 hover:bg-surface-3"
          @click="resetCols"
        >重置默认</button>
      </div>
    </div>

    <!-- 桌面：表格 -->
    <div class="hidden overflow-hidden rounded-[20px] border border-glass-line md:block">
      <table class="w-full border-collapse text-[13px]">
        <thead>
          <tr class="bg-nv-1">
            <th
              v-for="c in visibleColumns"
              :key="c.key"
              class="px-4 py-3 text-[11.5px] font-medium tracking-wide text-ink-3"
              :class="[c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left', canSort(c) ? 'cursor-pointer select-none hover:text-ink-1' : '']"
              :style="{ width: c.width }"
              @click="toggleSort(c)"
            >
              <span class="inline-flex items-center gap-1">
                {{ c.label }}
                <span v-if="canSort(c)" class="inline-flex flex-col text-[8px] leading-none">
                  <ChevronUp class="h-2.5 w-2.5" :class="sortKey === c.key && sortDir === 'asc' ? 'text-accent' : 'text-ink-3/50'" />
                  <ChevronDown class="h-2.5 w-2.5" :class="sortKey === c.key && sortDir === 'desc' ? 'text-accent' : 'text-ink-3/50'" />
                </span>
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in sortedRows"
            :key="key(row)"
            class="hairline-t transition-colors"
            :class="hoverable ? 'cursor-pointer hover:bg-nv-2' : ''"
            @click="emit('rowClick', row)"
          >
            <slot name="row" :row="row">
              <td
                v-for="c in visibleColumns"
                :key="c.key"
                class="px-4 py-2.5 text-ink-2"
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
    </div>

    <!-- 移动端：卡片列表 -->
    <div class="space-y-2 md:hidden">
      <slot name="card" v-for="row in sortedRows" :key="key(row)" :row="row">
        <button
          type="button"
          class="block w-full rounded-2xl border border-hairline bg-surface-1 p-3 text-left"
          @click="emit('rowClick', row)"
        >
          <div v-for="c in visibleColumns" :key="c.key" class="flex justify-between gap-2 py-0.5 text-[12.5px]">
            <span class="text-ink-3">{{ c.label }}</span>
            <span class="text-ink-1">{{ row[c.key] }}</span>
          </div>
        </button>
      </slot>
      <GlassEmpty v-if="!loading && !sortedRows.length" :compact="true" :text="emptyText" />
    </div>
  </div>
</template>
