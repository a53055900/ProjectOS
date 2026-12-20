<script setup lang="ts">
/** 全局确认弹窗宿主：挂在主布局一次，页面里用 confirmAction() 唤起 */
import { nextTick, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { answerConfirm, confirmState } from '@/composables/useConfirm'

/**
 * 危险动作默认焦点给「取消」，避免一个回车就把数据删了。
 * 用 data-role 找 DOM 而不是组件 ref：GlassButton 是多根组件，$el 拿不到按钮本体。
 */
watch(
  () => confirmState.open,
  async (v) => {
    if (!v) return
    await nextTick()
    // Teleport + Transition 下按钮要在下一帧才进 DOM，nextTick 之后再来一次
    const focusOnce = () => {
      const dialogs = document.querySelectorAll('[role="dialog"]')
      const dlg = dialogs[dialogs.length - 1]
      if (!dlg) return false
      const want = confirmState.tone === 'danger' ? confirmState.cancelText : confirmState.confirmText
      const btn = [...dlg.querySelectorAll('button')].find((b) => b.innerText.trim() === want)
      btn?.focus()
      return !!btn
    }
    // GlassModal 自己会在 nextTick 后把焦点放到面板上，会盖掉这次；
    // 因此延后再抢两次，最终落点仍是最安全的那个按钮
    focusOnce()
    setTimeout(focusOnce, 120)
    setTimeout(focusOnce, 320)
  },
)
</script>

<template>
  <GlassModal
    :open="confirmState.open"
    :title="confirmState.title"
    :width="confirmState.items?.length ? '520px' : '460px'"
    @close="answerConfirm(false)"
  >
    <p class="whitespace-pre-line text-[13px] leading-relaxed text-ink-2">{{ confirmState.message }}</p>
    <ul v-if="confirmState.items?.length" class="mt-3 space-y-1 rounded-xl bg-nv-2/70 px-3 py-2.5">
      <li v-for="(it, i) in confirmState.items" :key="i" class="flex gap-2 text-[12px] text-ink-2">
        <span class="text-ink-4">·</span>
        <span class="min-w-0 flex-1 break-words">{{ it }}</span>
      </li>
    </ul>
    <p v-if="confirmState.tone === 'danger'" class="mt-3 text-[12px] text-risk">这一步不可撤销，确认前请核对上面的对象。</p>
    <template #footer>
      <GlassButton class="cf-cancel" variant="secondary" size="md" @click="answerConfirm(false)">
        {{ confirmState.cancelText }}
      </GlassButton>
      <GlassButton
        class="cf-ok"
        :variant="confirmState.tone === 'danger' ? 'danger' : 'primary'"
        size="md"
        @click="answerConfirm(true)"
      >
        {{ confirmState.confirmText }}
      </GlassButton>
    </template>
  </GlassModal>
</template>