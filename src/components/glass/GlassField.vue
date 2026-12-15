<script setup lang="ts">
/** 表单行：统一标签 / 控件 / 必填标记 / 错误态布局 */
defineProps<{ label: string; required?: boolean; hint?: string; span?: 1 | 2; error?: string }>()
</script>

<template>
  <label class="block" :class="span === 2 ? 'sm:col-span-2' : ''">
    <span class="mb-1.5 flex items-center gap-1 text-[12px] font-medium" :class="error ? 'text-risk' : 'text-ink-3'">
      {{ label }}
      <span v-if="required" class="text-risk">*</span>
    </span>
    <div :class="error ? 'rounded-[14px] ring-1 ring-risk/60' : ''">
      <slot />
    </div>
    <span role="alert" v-if="error" class="mt-1 block text-[12px] text-risk">{{ error }}</span>
    <span v-else-if="hint" class="mt-1 block text-[12px] text-ink-4">{{ hint }}</span>
  </label>
</template>
