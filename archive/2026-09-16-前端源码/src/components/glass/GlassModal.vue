<script setup lang="ts">
/** 玻璃弹窗：桌面居中 Dialog；移动端自动降级为 Bottom Sheet */
import { onMounted, onUnmounted, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    title?: string
    subtitle?: string
    width?: string
    /** 移动端强制使用底部抽屉 */
    sheetOnMobile?: boolean
  }>(),
  { width: '540px', sheetOnMobile: true },
)

const emit = defineEmits<{ close: [] }>()

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.open) emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))

watch(
  () => props.open,
  (v) => {
    document.body.style.overflow = v ? 'hidden' : ''
  },
)
onUnmounted(() => (document.body.style.overflow = ''))
</script>

<template>
  <Teleport to="body">
    <Transition name="v-fade">
      <div v-if="open" class="fixed inset-0 z-[120] flex items-end justify-center sm:items-center">
        <div class="absolute inset-0 bg-black/55 backdrop-blur-[3px]" @click="emit('close')" />
        <div
          class="glass glass-strong anim-pop relative flex max-h-[92vh] w-full flex-col overflow-hidden"
          :class="sheetOnMobile ? 'rounded-t-[28px] sm:rounded-[28px]' : 'rounded-[28px]'"
          :style="{ maxWidth: width }"
        >
          <div
            v-if="sheetOnMobile"
            class="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-ink-4/50 sm:hidden"
            aria-hidden="true"
          />
          <header class="flex items-start justify-between gap-4 px-5 pt-5 pb-3 sm:px-6">
            <div class="min-w-0">
              <h2 class="t-display text-[17px] font-semibold text-ink-1">{{ title }}</h2>
              <p v-if="subtitle" class="mt-0.5 text-[12.5px] text-ink-3">{{ subtitle }}</p>
            </div>
            <button
              type="button"
              class="focus-ring -mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
              @click="emit('close')"
            >
              <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </header>
          <div class="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">
            <slot />
          </div>
          <footer
            v-if="$slots.footer"
            class="hairline-t flex items-center justify-end gap-2.5 bg-nv-1 px-5 py-3.5 sm:px-6"
          >
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
