<script setup lang="ts">
/**
 * 通用分页条：客户端分页与表格分页共用。
 * 只在总数超过一页时渲染，避免小列表底下多出一条没用的工具行。
 */
import { computed } from 'vue'
import GlassButton from './GlassButton.vue'

const props = withDefaults(
  defineProps<{
    total: number
    page: number
    per: number
    sizes?: number[]
    /** 简洁模式：手机上只显示「第 x/y 页 + 上/下页」 */
    compact?: boolean
  }>(),
  { sizes: () => [20, 50, 100], compact: false },
)

const emit = defineEmits<{ 'update:page': [page: number]; 'update:per': [per: number] }>()

const pages = computed(() => Math.max(1, Math.ceil(props.total / Math.max(1, props.per))))
const visible = computed(() => props.total > props.per)

function go(p: number) {
  emit('update:page', Math.min(pages.value, Math.max(1, p)))
}
function setPer(e: Event) {
  emit('update:per', Number((e.target as HTMLSelectElement).value))
}
</script>

<template>
  <div
    v-if="visible"
    class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-black/5 bg-bg-raise px-3 py-2 dark:border-white/10 md:rounded-none md:border-0 md:border-t md:border-black/5 md:bg-transparent md:px-4 md:py-2.5"
  >
    <span class="text-[12px] text-ink-3">
      共 <strong class="text-ink-1">{{ total }}</strong> 条 · 第 {{ page }} / {{ pages }} 页
    </span>
    <div class="flex items-center gap-1.5">
      <select
        v-if="!compact"
        class="focus-ring hidden rounded-lg border border-black/10 bg-bg-raise px-1.5 py-1 text-[12px] text-ink-2 md:block"
        :value="per"
        aria-label="每页显示条数"
        @change="setPer"
      >
        <option v-for="s in sizes" :key="s" :value="s">{{ s }} 条/页</option>
      </select>
      <GlassButton size="xs" :disabled="page <= 1" @click="go(page - 1)">上一页</GlassButton>
      <GlassButton size="xs" :disabled="page >= pages" @click="go(page + 1)">下一页</GlassButton>
    </div>
  </div>
</template>