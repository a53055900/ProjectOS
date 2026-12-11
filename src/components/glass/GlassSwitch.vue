<script setup lang="ts">
/** iOS 风格开关 */
const props = defineProps<{ modelValue: boolean; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()
</script>

<template>
  <button
    type="button"
    :disabled="disabled"
    class="focus-ring relative h-[30px] w-[50px] shrink-0 rounded-full border border-glass-line transition-colors duration-300 disabled:opacity-40"
    :class="props.modelValue ? 'bg-accent/85' : 'bg-nv-4'"
    @click="emit('update:modelValue', !props.modelValue)"
  >
    <span
      class="absolute top-[2px] left-[2px] h-[24px] w-[24px] rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.35)] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
      :class="props.modelValue ? 'translate-x-[20px]' : 'translate-x-0'"
    />
  </button>
</template>
