<script setup lang="ts">
/** 底部抽屉：移动端新增 / 编辑 / 详情的首选容器，桌面端居中呈现 */
import { ref, watch, onUnmounted } from 'vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    title?: string
    subtitle?: string
    /** 高度档位 */
    size?: 'auto' | 'half' | 'full'
    /** 桌面端是否仍用底部抽屉样式（false 则居中卡片） */
    alwaysSheet?: boolean
  }>(),
  { size: 'auto', title: '', subtitle: '' },
)

const emit = defineEmits<{ close: [] }>()

watch(
  () => props.open,
  (v) => {
    document.body.style.overflow = v ? 'hidden' : ''
    document.body.classList.toggle('sheet-open', v)
    if (v) dragY.value = 0
  },
)
onUnmounted(() => {
  document.body.style.overflow = ''
  document.body.classList.remove('sheet-open')
})

/* ---------------- 上下拖拽：往上给阻力，往下过 1/3 或快速一甩关闭 ---------------- */
const panel = ref<HTMLElement | null>(null)
const dragY = ref(0)
const dragging = ref(false)
let startY = 0
let lastY = 0

function onDown(e: PointerEvent) {
  dragging.value = true
  startY = e.clientY
  lastY = e.clientY
  ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
}
function onMove(e: PointerEvent) {
  if (!dragging.value) return
  const dy = e.clientY - startY
  // 上拖给 0.25 倍阻力，下拖 1 倍
  dragY.value = dy > 0 ? dy : dy * 0.25
  lastY = e.clientY
}
function onUp() {
  if (!dragging.value) return
  dragging.value = false
  const panelH = panel?.value?.offsetHeight ?? 420
  const speed = (lastY - startY) / 120
  if (dragY.value > panelH / 3 || speed > 0.85) {
    dragY.value = panelH + 80
    window.setTimeout(() => emit('close'), 90)
  } else {
    dragY.value = 0
  }
}

const H = { auto: 'max-h-[88vh]', half: 'h-[62vh]', full: 'h-[92vh]' } as const
</script>

<template>
  <Teleport to="body">
    <Transition name="v-fade">
      <div
        v-if="open"
        class="fixed inset-0 z-[130] flex items-end justify-center"
        :class="alwaysSheet ? '' : 'sm:items-center'"
      >
        <div class="absolute inset-0 bg-black/55 backdrop-blur-[3px]" @click="emit('close')" />
        <div
          ref="panel"
          class="glass glass-strong glass-sheet relative flex w-full flex-col overflow-hidden rounded-t-[30px] sm:rounded-[28px] sm:max-w-[560px]"
          :class="H[size]"
          :style="{
            transform: `translateY(${dragY}px)`,
            transition: dragging ? 'none' : 'transform 380ms var(--spring)',
            animation: dragY === 0 ? 'm-spring-up 460ms var(--spring) both' : undefined,
          }"
        >
          <div
            class="flex shrink-0 cursor-grab touch-none justify-center pt-2.5 pb-1 active:cursor-grabbing sm:hidden"
            @pointerdown="onDown"
            @pointermove="onMove"
            @pointerup="onUp"
            @pointercancel="onUp"
          >
            <div class="h-1 w-10 rounded-full bg-ink-4/50" aria-hidden="true" />
          </div>
          <header class="flex items-start justify-between gap-4 px-5 pt-4 pb-3 sm:pt-5">
            <div class="min-w-0">
              <h2 class="t-display text-[17px] font-semibold text-ink-1">{{ title }}</h2>
              <p v-if="subtitle" class="mt-0.5 text-[12.5px] text-ink-3">{{ subtitle }}</p>
            </div>
            <button
              type="button"
              class="focus-ring touch-target -mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-3 transition-[background-color,color,transform] duration-300 hover:rotate-90 hover:bg-nv-5 hover:text-ink-1"
              aria-label="关闭"
              @click="emit('close')"
            >
              <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </header>
          <div class="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5">
            <slot />
          </div>
          <footer
            v-if="$slots.footer"
            class="hairline-t flex items-center justify-end gap-2.5 bg-nv-1 px-5 py-3.5"
            :style="{ paddingBottom: 'calc(0.875rem + env(safe-area-inset-bottom))' }"
          >
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
