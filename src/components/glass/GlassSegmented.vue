<script setup lang="ts">
/** iOS 风格分段控件（Segmented Control），带滑动指示条 */
import { ref, watch, nextTick, onMounted } from 'vue'

export interface SegmentOption {
  value: string
  label: string
  badge?: number | string
}

const props = withDefaults(
  defineProps<{
    modelValue: string | undefined
    options: SegmentOption[]
    size?: 'sm' | 'md'
    scrollable?: boolean
  }>(),
  { size: 'md', scrollable: true },
)

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const wrap = ref<HTMLElement | null>(null)
const indicator = ref({ left: 0, width: 0, ready: false })

function moveIndicator() {
  const el = wrap.value?.querySelector<HTMLElement>(`[data-seg="${props.modelValue}"]`)
  if (!el || !wrap.value) return
  indicator.value = { left: el.offsetLeft, width: el.offsetWidth, ready: true }
}

onMounted(() => nextTick(moveIndicator))
watch(() => [props.modelValue, props.options.length], () => nextTick(moveIndicator))
</script>

<template>
  <div
    ref="wrap"
    class="glass relative inline-flex shrink-0 items-center gap-0.5 rounded-full p-1"
    :class="[scrollable ? 'max-w-full overflow-x-auto no-scrollbar' : '']"
  >
    <span
      v-if="indicator.ready"
      class="pointer-events-none absolute top-1 rounded-full bg-nv-5 shadow-[0_1px_0_0_rgba(255,255,255,0.16)_inset,0_6px_16px_-8px_rgba(0,0,0,0.7)] transition-all duration-[380ms] ease-[cubic-bezier(0.32,0.72,0,1)]"
      :style="{
        left: indicator.left + 'px',
        width: indicator.width + 'px',
        height: size === 'sm' ? 'calc(100% - 8px)' : 'calc(100% - 8px)',
      }"
    />
    <button
      v-for="o in options"
      :key="o.value"
      :data-seg="o.value"
      type="button"
      class="relative z-10 shrink-0 whitespace-nowrap rounded-full font-medium transition-colors duration-200"
      :class="[
        size === 'sm' ? 'h-7 px-3 text-[12px]' : 'h-8.5 px-4 text-[13px]',
        modelValue === o.value ? 'text-ink-1' : 'text-ink-3 hover:text-ink-2',
      ]"
      @click="emit('update:modelValue', o.value)"
    >
      {{ o.label }}
      <span
        v-if="o.badge !== undefined"
        class="ml-1.5 rounded-full bg-nv-5 px-1.5 py-px text-[10px] text-ink-2"
        >{{ o.badge }}</span
      >
    </button>
  </div>
</template>
