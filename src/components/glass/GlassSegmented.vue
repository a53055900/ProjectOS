<script setup lang="ts">
/** iOS 风格分段控件（Segmented Control），带滑动指示条 */
import { ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'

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
    /** 等分铺满容器：项多、容器窄时用它，避免最后一项被切掉 */
    fill?: boolean
  }>(),
  { size: 'md', scrollable: true, fill: false },
)

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const wrap = ref<HTMLElement | null>(null)
const indicator = ref({ left: 0, width: 0, ready: false })

function moveIndicator() {
  const el = wrap.value?.querySelector<HTMLElement>(`[data-seg="${props.modelValue}"]`)
  if (!el || !wrap.value) return
  indicator.value = { left: el.offsetLeft, width: el.offsetWidth, ready: true }
  // 选中的分段被挤出可视区时，横向滚回来（手机上「已验收」这类尾巴不再永远看不见）
  const host = wrap.value
  const pad = 8
  if (el.offsetLeft < host.scrollLeft + pad) host.scrollTo({ left: el.offsetLeft - pad, behavior: 'smooth' })
  else if (el.offsetLeft + el.offsetWidth > host.scrollLeft + host.clientWidth - pad) {
    host.scrollTo({ left: el.offsetLeft + el.offsetWidth - host.clientWidth + pad, behavior: 'smooth' })
  }
}

/* 只在还有内容被切掉时才挂渐隐：滚到最右就收起，避免尾巴永远糊一层 */
const fadeLeft = ref(false)
const fadeRight = ref(false)
function updateFade() {
  const el = wrap.value
  if (!el) return
  fadeLeft.value = el.scrollLeft > 2
  fadeRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
}

onMounted(() =>
  nextTick(() => {
    moveIndicator()
    updateFade()
    window.addEventListener('resize', resize, { passive: true })
  }),
)
function resize() { moveIndicator(); updateFade() }
onBeforeUnmount(() => window.removeEventListener('resize', resize))
watch(() => [props.modelValue, props.options.length], () =>
  nextTick(() => {
    moveIndicator()
    updateFade()
  }),
)
</script>

<template>
  <div
    ref="wrap"
    class="seg-track relative inline-flex shrink-0 items-center gap-0.5 rounded-full p-1"
    :class="[
      fill ? 'w-full min-w-0' : '',
      scrollable && !fill ? 'no-scrollbar max-w-full overflow-x-auto' : '',
      scrollable && !fill && fadeLeft && fadeRight ? 'fade-x-both' : scrollable && !fill && fadeRight ? 'fade-x' : '',
    ]"
    @scroll.passive="updateFade"
  >
    <span
      v-if="indicator.ready"
      class="seg-thumb pointer-events-none absolute top-1 rounded-full transition-[left,width,background-color] duration-[380ms] ease-[cubic-bezier(0.22,1.18,0.36,1)]"
      :style="{
        left: indicator.left + 'px',
        width: indicator.width + 'px',
        height: size === 'sm' ? 'calc(100% - 8px)' : 'calc(100% - 8px)',
      }"
    />
    <button
      v-for="o in options"
      :key="o.value"
      :data-seg="o.value" :aria-pressed="modelValue === o.value"
      type="button"
      class="relative z-10 rounded-full font-medium transition-colors duration-200"
      :class="[
        fill ? 'min-w-0 flex-1 basis-0 truncate text-center' : 'shrink-0 whitespace-nowrap',
        fill ? 'max-sm:min-w-0 max-sm:flex-1 max-sm:basis-0 max-sm:px-1 max-sm:text-center' : 'flex-none',
        size === 'sm' ? 'h-8 px-2 text-[12px] sm:px-3 sm:text-[12.5px]' : 'h-9 px-3 text-[13px] sm:px-4 sm:text-[13.5px]',
        fill ? '!px-1' : '',
        modelValue === o.value ? 'text-ink-1' : 'text-ink-2 hover:text-ink-1',
      ]"
      @click="emit('update:modelValue', o.value)"
    >
      {{ o.label }}
      <span
        v-if="o.badge !== undefined"
        class="ml-1.5 rounded-full bg-nv-5 px-1.5 py-px text-[12px] text-ink-2"
        >{{ o.badge }}</span
      >
    </button>
  </div>
</template>
