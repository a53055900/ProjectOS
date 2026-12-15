<script setup lang="ts">
/** 骨架屏：数据加载中的玻璃占位 */
withDefaults(defineProps<{ lines?: number; height?: number }>(), { lines: 3, height: 14 })
</script>

<template>
  <div class="space-y-2.5">
    <div
      v-for="i in lines"
      :key="i"
      class="relative overflow-hidden rounded-[12px] bg-nv-3"
      :style="{
        height: height + 'px',
        width: i === lines ? '62%' : '100%',
        backgroundImage:
          'linear-gradient(90deg, transparent 0%, var(--skeleton-shimmer) 50%, transparent 100%)',
        backgroundSize: '200% 100%',
        animation: 'shimmer 1.5s infinite linear',
      }"
    />
  </div>
</template>
