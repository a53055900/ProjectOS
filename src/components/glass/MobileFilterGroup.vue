<script setup lang="ts">
/**
 * 移动端筛选抽屉：手机上「筛选」按钮留在工具条里，点开从底部升起一个面板，
 * 次要条件在面板里两列排布，面板底部给「重置 / 查看结果」。
 * 桌面端保持行内平铺，键盘操作习惯不变。
 *
 * 关键点：筛选控件只渲染一份实例（不是抽屉一份、页面一份），
 * 靠 class 在两种形态间切换，避免两份 v-model 互相打架。
 */
import { ref } from 'vue'
import { ChevronDown, RotateCcw, SlidersHorizontal, X } from '@lucide/vue'

withDefaults(
  defineProps<{
    label?: string
    /** 已启用的条件数，显示在按钮上 */
    count?: number
    /** 抽屉标题 */
    title?: string
    /** 面板底部是否显示「重置」 */
    resettable?: boolean
  }>(),
  { label: '筛选', title: '筛选条件', resettable: true },
)

const emit = defineEmits<{ reset: [] }>()

const open = ref(false)
const closing = ref(false)

function show() {
  open.value = true
  closing.value = false
  document.body.classList.add('sheet-open')
}
function hide() {
  closing.value = true
  document.body.classList.remove('sheet-open')
  window.setTimeout(() => {
    open.value = false
    closing.value = false
  }, 180)
}
</script>

<template>
  <div class="w-full sm:w-auto">
    <!-- 手机：触发按钮 -->
    <button
      type="button"
      class="focus-ring flex h-10 w-full items-center justify-center gap-1.5 rounded-[13px] bg-nv-2 text-[13px] font-medium text-ink-2 sm:hidden"
      :class="count ? 'text-ink-1' : ''"
      :aria-expanded="open"
      aria-haspopup="dialog"
      @click="open ? hide() : show()"
    >
      <SlidersHorizontal class="h-4 w-4" aria-hidden="true" />
      {{ label }}
      <span
        v-if="count"
        class="rounded-full bg-accent/15 px-1.5 text-[12px] font-semibold text-accent"
      >{{ count }}</span>
      <ChevronDown class="ml-auto mr-3 h-4 w-4 transition-transform" :class="open ? 'rotate-180' : ''" aria-hidden="true" />
    </button>

    <!-- 遮罩（仅手机） -->
    <div
      v-if="open"
      class="fixed inset-0 z-[125] bg-black/50 backdrop-blur-[2px] transition-opacity duration-200 sm:hidden"
      :class="closing ? 'opacity-0' : 'opacity-100'"
      aria-hidden="true"
      @click="hide()"
    />

    <!-- 桌面：行内平铺 -->
    <div v-if="!open" class="hidden sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
      <slot />
    </div>

    <!-- 手机：底部抽屉 -->
    <Teleport to="body">
      <div
        v-if="open"
        class="fixed inset-x-0 bottom-0 z-[126] flex max-h-[82dvh] flex-col overflow-hidden rounded-t-[26px] border border-glass-line bg-surface-1 shadow-float sm:hidden"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        :style="{
          paddingBottom: 'env(safe-area-inset-bottom)',
          animation: closing ? 'none' : 'm-spring-up 380ms var(--spring) both',
          transform: closing ? 'translateY(100%)' : undefined,
          transition: closing ? 'transform 180ms ease-in' : undefined,
        }"
      >
        <div class="flex shrink-0 items-center justify-between px-4 pt-3 pb-2">
          <h2 class="text-[15px] font-semibold text-ink-1">{{ title }}</h2>
          <button
            type="button"
            class="focus-ring grid h-9 w-9 place-items-center rounded-full text-ink-3 hover:bg-nv-5 hover:text-ink-1"
            aria-label="关闭筛选"
            @click="hide()"
          >
            <X class="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div class="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          <div class="grid grid-cols-1 items-center gap-3 min-[430px]:grid-cols-2">
            <slot />
          </div>
        </div>
        <div class="hairline-t flex shrink-0 items-center gap-2 bg-nv-1 px-4 py-3">
          <button
            v-if="resettable"
            type="button"
            class="focus-ring flex h-10 flex-1 items-center justify-center gap-1.5 rounded-[13px] bg-nv-2 text-[13px] text-ink-2"
            @click="emit('reset')"
          >
            <RotateCcw class="h-3.5 w-3.5" aria-hidden="true" />重置
          </button>
          <button
            type="button"
            class="focus-ring flex h-10 flex-[1.4] items-center justify-center rounded-[13px] bg-accent text-[13.5px] font-semibold text-white"
            @click="hide()"
          >
            查看结果
          </button>
        </div>
      </div>
    </Teleport>
  </div>
</template>