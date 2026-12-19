<script setup lang="ts">
/** 玻璃弹窗：桌面居中 Dialog；移动端自动降级为 Bottom Sheet */
import { nextTick, onUnmounted, ref, watch } from 'vue'
import { isTopModal, lockScroll, popModal, pushModal, unlockScroll } from '@/utils/modalStack'

const props = withDefaults(
  defineProps<{
    open: boolean
    title?: string
    subtitle?: string
    width?: string
    /** 移动端强制使用底部抽屉 */
    sheetOnMobile?: boolean
    /** 是否允许关闭（Esc / 点遮罩 / 关闭按钮）。强制流程传 false */
    dismissible?: boolean
  }>(),
  { width: '540px', sheetOnMobile: true, dismissible: true },
)

const emit = defineEmits<{ close: [] }>()

const panel = ref<HTMLElement | null>(null)
/** 本层在弹窗栈里的身份：决定谁响应 Esc、谁负责锁滚动 */
const stackToken = Symbol('glass-modal')
let lastFocused: HTMLElement | null = null
const uid = Math.random().toString(36).slice(2, 8)
const titleId = `gm-title-${uid}`
const descId = `gm-desc-${uid}`

const FOCUSABLE =
  'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'

function close() {
  if (!props.dismissible) return
  emit('close')
}

/** 键盘：Esc 关闭（可关闭时）+ Tab 焦点圈在弹窗内 */
function onKey(e: KeyboardEvent) {
  if (!props.open) return
  // 叠层时只有最上层响应，否则一次 Esc 会把下面正在填的表单也关掉
  if (!isTopModal(stackToken)) return
  if (e.key === 'Escape') {
    if (props.dismissible) {
      e.stopPropagation()
      close()
    }
    return
  }
  if (e.key !== 'Tab') return
  const root = panel.value
  if (!root) return
  const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
  if (!items.length) {
    e.preventDefault()
    root.focus()
    return
  }
  const first = items[0]!
  const last = items[items.length - 1]!
  const active = document.activeElement as HTMLElement | null
  if (e.shiftKey) {
    if (active === first || active === root || !root.contains(active)) {
      e.preventDefault()
      last.focus()
    }
  } else if (active === last) {
    e.preventDefault()
    first.focus()
  }
}

/* V4：keydown 只在弹窗真正打开时挂载。页面里常驻的十几个 GlassModal
   关闭状态下不再占监听器，也避免组件被过渡动画延迟销毁时在 window 上堆积。 */
let keyBound = false
function bindKey() {
  if (keyBound) return
  window.addEventListener('keydown', onKey, true)
  keyBound = true
}
function unbindKey() {
  if (!keyBound) return
  window.removeEventListener('keydown', onKey, true)
  keyBound = false
}

watch(
  () => props.open,
  async (v) => {
    if (v) {
      bindKey()
      pushModal(stackToken)
      lockScroll()
    } else {
      unbindKey()
      popModal(stackToken)
      unlockScroll()
    }
    if (v) {
      lastFocused = (document.activeElement as HTMLElement | null) ?? null
      await nextTick()
      panel.value?.focus()
    } else {
      lastFocused?.focus?.()
      lastFocused = null
    }
  },
)
onUnmounted(() => {
  unbindKey()
  popModal(stackToken)
  if (props.open) unlockScroll()
})
</script>

<template>
  <Teleport to="body">
    <Transition name="v-fade">
      <div v-if="open" class="fixed inset-0 z-[120] flex items-end justify-center sm:items-center">
        <div class="absolute inset-0 bg-black/55 backdrop-blur-[3px]" aria-hidden="true" @click="close" />
        <div
          ref="panel"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="title ? titleId : undefined"
          :aria-describedby="subtitle ? descId : undefined"
          tabindex="-1"
          class="glass glass-strong glass-sheet anim-pop relative flex max-h-[calc(100dvh-1rem)] w-full flex-col overflow-hidden outline-none"
          :class="sheetOnMobile ? 'rounded-t-[28px] sm:rounded-[24px]' : 'rounded-[24px]'"
          :style="{ maxWidth: width }"
        >
          <div
            v-if="sheetOnMobile"
            class="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-ink-4/50 sm:hidden"
            aria-hidden="true"
          />
          <header class="flex items-start justify-between gap-4 px-5 pt-5 pb-3 sm:px-6">
            <div class="min-w-0">
              <h2 :id="titleId" class="t-display text-[17px] font-semibold text-ink-1">{{ title }}</h2>
              <p v-if="subtitle" :id="descId" class="mt-0.5 text-[12px] text-ink-3">{{ subtitle }}</p>
            </div>
            <button
              v-if="dismissible"
              type="button"
              class="focus-ring -mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
              aria-label="关闭弹窗"
              @click="close"
            >
              <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </header>
          <div class="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">
            <slot />
          </div>
          <footer
            v-if="$slots.footer"
            class="hairline-t flex shrink-0 flex-col-reverse items-stretch gap-2 bg-nv-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-end sm:gap-2.5 sm:px-6 sm:py-3.5"
          >
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>