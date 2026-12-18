<script setup lang="ts">
/** 浮动玻璃工具条：页面顶部的标题区 / 筛选区容器 */
defineProps<{ sticky?: boolean; blur?: number }>()
</script>

<template>
  <div
    class="glass relative z-20 flex flex-wrap items-center justify-between gap-3 rounded-[20px] px-4 py-3"
    :class="sticky ? 'sticky top-3' : ''"
    :style="{ backdropFilter: `blur(${blur ?? 28}px) saturate(180%)` }"
  >
    <div class="flex min-w-0 flex-1 items-center gap-3">
      <slot name="left" />
    </div>
    <div class="flex shrink-0 items-center gap-2">
      <slot />
      <slot name="right" />
    </div>
  </div>
</template>
