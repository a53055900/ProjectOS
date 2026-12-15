<script setup lang="ts">
/** 页面标题区：大标题 + 副标题 + 右侧操作 */
defineProps<{ title: string; subtitle?: string }>()
</script>

<template>
  <div class="mb-4 flex flex-wrap items-end justify-between gap-3 px-1">
    <div class="min-w-0">
      <h1 class="t-display text-[24px] font-semibold leading-tight text-ink-1 sm:text-[28px]">{{ title }}</h1>
      <p v-if="subtitle" class="mt-1 text-[13px] text-ink-3">{{ subtitle }}</p>
    </div>
    <div class="flex shrink-0 items-center gap-2">
      <slot name="actions" />
    </div>
  </div>
</template>
