<script setup lang="ts">
/** 底部抽屉：移动端新增 / 编辑 / 详情的首选容器，桌面端居中呈现 */
import { watch, onUnmounted } from 'vue'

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
  },
)
onUnmounted(() => (document.body.style.overflow = ''))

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
          class="glass glass-strong relative flex w-full flex-col overflow-hidden rounded-t-[30px] max-sm:anim-sheet sm:rounded-[28px] sm:anim-pop sm:max-w-[560px]"
          :class="H[size]"
        >
          <div class="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-ink-4/50 sm:hidden" aria-hidden="true" />
          <header class="flex items-start justify-between gap-4 px-5 pt-4 pb-3 sm:pt-5">
            <div class="min-w-0">
              <h2 class="t-display text-[17px] font-semibold text-ink-1">{{ title }}</h2>
              <p v-if="subtitle" class="mt-0.5 text-[12.5px] text-ink-3">{{ subtitle }}</p>
            </div>
            <button
              type="button"
              class="focus-ring -mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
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
