<script setup lang="ts">
/** 空状态占位 */
withDefaults(defineProps<{ text?: string; hint?: string; compact?: boolean }>(), { text: '暂无数据' })
</script>

<template>
  <div
    class="flex flex-col items-center justify-center gap-2 text-center"
    :class="compact ? 'py-8' : 'py-14'"
  >
    <div class="glass grid h-12 w-12 place-items-center rounded-[18px] text-ink-4">
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
        <path d="M3 7h18M3 12h12M3 17h7" />
      </svg>
    </div>
    <p class="text-[13px] text-ink-3">{{ text }}</p>
    <p v-if="hint" class="max-w-[260px] text-[12px] text-ink-4">{{ hint }}</p>
    <slot />
  </div>
</template>
