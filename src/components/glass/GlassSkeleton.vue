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
          'linear-gradient(100deg, rgba(255,255,255,0) 20%, var(--skeleton-shimmer) 48%, rgba(255,255,255,0) 76%)',
        backgroundSize: '220% 100%',
        backgroundRepeat: 'no-repeat',
        animation: `shimmer 1.35s ${i * 0.06}s infinite var(--ease-out)`,
        opacity: 0.9,
      }"
    />
  </div>
</template>
