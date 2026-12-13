<script setup lang="ts" generic="T extends Record<string, any>">
/**
 * 通用 CRUD 表格壳：封装「工具条（搜索 + 新增）+ 加载骨架 + 空态 + GlassTable」，
 * 消除各视图重复的表格外壳样板。视图只需提供 columns / rows / #row / #card，
 * 并自行保留差异化的表单与弹窗。新增 / 行点击通过事件上抛。
 *
 * - searchable + searchFields：内置客户端关键字过滤
 * - newLabel：渲染右上角「+ 新增」按钮，点击 emit('new')
 * - #toolbar / #actions：工具条左 / 右扩展（如导出、筛选器）
 */
import { computed, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassTable from '@/components/glass/GlassTable.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import { filterRowsByKeyword } from '@/utils/crud'
import { Plus, Search, TriangleAlert } from '@lucide/vue'

interface ColDef {
  key: string
  label: string
  width?: string
  align?: 'left' | 'right' | 'center'
  sortBy?: (row: T) => string | number
  sortType?: 'auto' | 'number' | 'string' | 'date'
  defaultHidden?: boolean
  required?: boolean
}

const props = withDefaults(
  defineProps<{
    columns: ColDef[]
    rows: T[]
    loading?: boolean
    rowKey?: string | ((row: T) => string)
    persistKey?: string
    emptyText?: string
    /** 渲染「+ 新增」按钮；不传则不显示（由视图自行决定入口） */
    newLabel?: string
    /** 启用内置关键字搜索 */
    searchable?: boolean
    searchPlaceholder?: string
    /** 参与搜索的字段；留空匹配全部顶层字段 */
    searchFields?: (keyof T | string)[]
    /** 行 hover 高亮（透传给内部 GlassTable） */
    hoverable?: boolean
    /** 服务端分页信息：传入后表格底部出现分页条 */
    paging?: { page: number; pageSize: number; total: number }
    /** 客户端分页（默认开）：行数超过 perPage 时表格内切片并显示分页条 */
    paginate?: boolean
    perPage?: number
    /** 搜索交给服务端：开启后不再本地过滤，只把关键字上抛给父级请求 */
    serverSearch?: boolean
    /** 取数失败时的文案：有值就地在位显示「没加载出来 + 重试」，不要把整页顶掉 */
    error?: string
  }>(),
  { emptyText: '暂无数据', loading: false, paginate: true, perPage: 50 },
)

const emit = defineEmits<{
  retry: []
  new: []
  rowClick: [row: T]
  'update:keyword': [kw: string]
  'update:page': [page: number]
  'update:pageSize': [pageSize: number]
}>()

const keyword = ref('')
/** serverSearch 时不本地过滤：rows 已经是服务端按关键字筛好的一页 */
const shown = computed(() =>
  props.searchable && !props.serverSearch ? filterRowsByKeyword(props.rows, keyword.value, props.searchFields) : props.rows,
)

function onKeyword(v: string | number | undefined) {
  keyword.value = v == null ? '' : String(v)
  emit('update:keyword', keyword.value)
}
</script>

<template>
  <div class="w-full">
    <!-- 工具条：左扩展 / 搜索 / 右扩展（导出等）/ 新增 -->
    <div v-if="$slots.toolbar || searchable || $slots.actions || newLabel" class="mb-3 flex flex-wrap items-center gap-2.5">
      <slot name="toolbar" />
      <GlassInput
        v-if="searchable"
        :model-value="keyword"
        type="search"
        size="sm"
        :placeholder="searchPlaceholder || '搜索…'"
        class="min-w-[180px] flex-1"
        @update:model-value="onKeyword"
      >
        <template #icon><Search class="h-4 w-4" /></template>
      </GlassInput>
      <div class="ml-auto flex items-center gap-2">
        <slot name="actions" />
        <GlassButton v-if="newLabel" variant="primary" size="sm" @click="emit('new')">
          <Plus class="h-4 w-4" :stroke-width="2.4" />{{ newLabel }}
        </GlassButton>
      </div>
    </div>

    <GlassCard padding="none" radius="xl">
      <GlassSkeleton v-if="loading" class="h-40" />
      <div v-else-if="error" class="flex flex-col items-center gap-3 px-4 py-12 text-center">
        <span class="grid h-10 w-10 place-items-center rounded-full bg-risk/12 text-risk">
          <TriangleAlert class="h-4.5 w-4.5" />
        </span>
        <div>
          <p class="text-[13.5px] font-medium text-ink-1">数据没加载出来</p>
          <p class="mt-1 text-[12px] text-ink-3">{{ error }}</p>
        </div>
        <GlassButton size="sm" variant="secondary" @click="emit('retry')">重试</GlassButton>
      </div>
      <GlassEmpty v-else-if="!shown.length" :text="emptyText" />

      <GlassTable
        v-else
        :columns="columns"
        :rows="shown"
        :loading="loading"
        :row-key="rowKey"
        :persist-key="persistKey"
        :hoverable="hoverable"
        :paging="paging"
        :paginate="paginate && !paging"
        :per-page="perPage"
        @row-click="(r: T) => emit('rowClick', r)"
        @update:page="(p: number) => emit('update:page', p)"
        @update:page-size="(n: number) => emit('update:pageSize', n)"
      >
        <template v-for="(_, name) in $slots" #[name]="slotData">
          <slot :name="name" v-bind="slotData" />
        </template>
      </GlassTable>
    </GlassCard>
  </div>
</template>
