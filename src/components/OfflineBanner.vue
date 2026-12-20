<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { connectionState } from '@/data/connection'
import { staleState } from '@/data/getCache'
import { pendingCount } from '@/data/fieldQueue'

/**
 * 断网横幅 —— 架构设计 §5.4 / P0-F1
 * offline 时展示：告知可继续查看缓存页面，且拍照、日报、成本补录会先落本机队列。
 */
const visible = computed(() => connectionState.value === 'offline')
/** 离线时页面用的是过期缓存就明说，避免把旧数字当成实时数 */
const staleHint = ref(false)
watch(() => staleState.count, (n) => { if (n > 0) staleHint.value = true })
const pending = ref(0)
let timer: number | undefined

async function refresh() {
  try { pending.value = await pendingCount() } catch { pending.value = 0 }
}

onMounted(() => {
  void refresh()
  timer = window.setInterval(refresh, 15000)
})
onUnmounted(() => { if (timer) window.clearInterval(timer) })
watch(visible, (v) => { if (v) void refresh() })
</script>

<template>
  <Transition name="glass-in">
    <div v-if="visible" class="lg-offline-banner glass" role="status">
      <span class="lg-offline-banner__dot" aria-hidden="true" />
      <span class="lg-offline-banner__text">
        当前离线：已缓存的页面可以继续看；拍照、日报、成本会先存本机，联网后自动上传<template v-if="pending">（待同步 {{ pending }} 条）</template>。<template v-if="staleHint">当前显示的是断网前最后一次读取的数据。</template>
      </span>
    </div>
  </Transition>
</template>