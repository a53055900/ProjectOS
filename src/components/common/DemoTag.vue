<script setup lang="ts">
/** 行级演示标记：贴在项目名/编号旁，避免把 demo 数据当真实业绩看 */
withDefaults(defineProps<{ compact?: boolean }>(), { compact: false })
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center rounded-full bg-warn/12 font-medium text-warn align-middle"
    :class="compact ? 'px-1.5 py-0 text-[11px]' : 'px-1.5 py-[1px] text-[11.5px]'"
    title="演示数据，不计入经营统计"
  >
    演示
  </span>
</template>