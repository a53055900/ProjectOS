<script setup lang="ts">
/** 全局轻提示：右上角玻璃浮层 */
import { useToast, type ToastTone } from '@/composables/useToast'

const { items } = useToast()

const ICON: Record<ToastTone, string> = {
  info: 'M12 8h.01M11 12h1v4h1',
  ok: 'm5 13 4 4L19 7',
  warn: 'M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  risk: 'M18 6 6 18M6 6l12 12',
}
const COLOR: Record<ToastTone, string> = {
  info: 'var(--badge-accent-fg)',
  ok: 'var(--badge-ok-fg)',
  warn: 'var(--badge-warn-fg)',
  risk: 'var(--badge-risk-fg)',
}
</script>

<template>
  <Teleport to="body">
    <div class="glass-toast-host pointer-events-none fixed left-1/2 top-[calc(0.75rem+var(--sat))] z-[200] flex w-[min(92vw,400px)] -translate-x-1/2 flex-col gap-2" aria-live="polite" aria-atomic="false">
      <TransitionGroup name="v-rise">
        <div
          v-for="t in items"
          :key="t.id"
          class="glass glass-strong pointer-events-auto flex items-start gap-2.5 rounded-[16px] px-3.5 py-3"
          role="status"
        >
          <svg
            class="mt-0.5 h-4 w-4 shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            :stroke="COLOR[t.tone]"
            stroke-width="2.1"
            stroke-linecap="round"
          >
            <path :d="ICON[t.tone]" />
          </svg>
          <div class="min-w-0 flex-1">
            <p class="text-[13px] font-medium text-ink-1">{{ t.title }}</p>
            <p v-if="t.desc" class="mt-0.5 text-[12px] text-ink-3">{{ t.desc }}</p>
          </div>
          <span class="sr-only">{{ t.tone === 'risk' ? '错误' : t.tone === 'warn' ? '提醒' : t.tone === 'ok' ? '成功' : '提示' }}</span>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>
