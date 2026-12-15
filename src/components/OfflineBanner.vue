<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { connectionState } from '@/data/connection'
import { pendingCount } from '@/data/queue'

/**
 * 断网横幅 —— 架构设计 §5.4
 * 仅在 offline 状态展示；文案采用需求文档 DATA-06 的口径，
 * 明确告知「保存成功」当前只代表写入本机浏览器。
 */
const visible = computed(() => connectionState.value === 'offline')
const pending = ref(0)
let timer: ReturnType<typeof setInterval> | undefined

async function refresh() {
  try {
    pending.value = await pendingCount()
  } catch {
    pending.value = 0
  }
}

onMounted(() => {
  void refresh()
  timer = setInterval(() => void refresh(), 3000)
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
})
</script>

<template>
  <Transition name="glass-in">
    <div v-if="visible" class="lg-offline-banner glass" role="status">
      <span class="lg-offline-banner__dot" aria-hidden="true" />
      <span class="lg-offline-banner__text">
        离线模式：数据保存在本机浏览器，服务器恢复后会自动补传。
      </span>
      <span v-if="pending > 0" class="lg-offline-banner__pending">{{ pending }} 条待补传</span>
    </div>
  </Transition>
</template>
