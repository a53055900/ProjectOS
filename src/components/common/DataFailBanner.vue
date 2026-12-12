<script setup lang="ts">
/**
 * 全站数据失败兜底条
 * 视图自带的「就地重试」覆盖 9 个列表页；其余卡片页/详情页没有自己的重试入口，
 * 由这里统一接住网络级失败，给出一次整页重载，不让页面停在半截数据上。
 */
import { onMounted, onUnmounted, ref } from 'vue'
import { CloudOff, X } from '@lucide/vue'

const visible = ref(false)
const detail = ref('')
const count = ref(0)
let timer: number | undefined

function onFail(e: Event) {
  const msg = (e as CustomEvent<string>).detail || '网络或服务异常'
  detail.value = msg
  count.value += 1
  visible.value = true
  if (timer) window.clearTimeout(timer)
  timer = window.setTimeout(() => (visible.value = false), 15000)
}

function reload() {
  visible.value = false
  location.reload()
}

onMounted(() => window.addEventListener('projectos:data-error', onFail))
onUnmounted(() => {
  window.removeEventListener('projectos:data-error', onFail)
  if (timer) window.clearTimeout(timer)
})
</script>

<template>
  <Teleport to="body">
  <Transition name="v-fade">
    <div
      v-if="visible"
      class="fixed left-1/2 top-3 z-[140] w-[min(560px,calc(100vw-24px))] -translate-x-1/2"
      role="status"
    >
      <div class="glass glass-strong flex items-center gap-3 rounded-[16px] border border-warn/30 px-3.5 py-2.5 shadow-lg">
        <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-warn/14 text-warn">
          <CloudOff class="h-4 w-4" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-[13px] font-medium text-ink-1">有数据没加载出来</p>
          <p class="truncate text-[12px] text-ink-3">{{ detail }}<span v-if="count > 1"> · 已失败 {{ count }} 次</span></p>
        </div>
        <button
          type="button"
          class="focus-ring shrink-0 rounded-full bg-accent px-3 py-1.5 text-[12.5px] font-medium text-white"
          @click="reload"
        >
          重新加载
        </button>
        <button
          type="button"
          class="focus-ring grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-nv-3"
          aria-label="忽略"
          @click="visible = false"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
    </div>
  </Transition>
  </Teleport>
</template>