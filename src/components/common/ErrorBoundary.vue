<script setup lang="ts">
/**
 * 错误边界：捕获子树渲染 / 生命周期钩子中的未捕获错误，
 * 显示降级 UI + 重试，避免整页白屏。
 * 离线单机无后端，仅集中 console 留痕，不阻断其余交互。
 */
import { ref, onErrorCaptured } from 'vue'
import GlassButton from '@/components/glass/GlassButton.vue'

withDefaults(
  defineProps<{
    /** 出错时的提示文案 */
    message?: string
  }>(),
  { message: '页面渲染出错' },
)

const error = ref<Error | null>(null)
const resetKey = ref(0)

onErrorCaptured((err) => {
  error.value = err instanceof Error ? err : new Error(String(err))
  // 集中留痕，便于排查本地数据/渲染问题
  console.error('[ErrorBoundary] 已捕获子树渲染错误：', err)
  // 返回 false 阻止错误向上冒泡，避免重复处理或触发外层白屏
  return false
})

function retry() {
  error.value = null
  // 变更 key 强制重挂载子树，给组件一次干净的重试机会
  resetKey.value += 1
}

/**
 * 路由切换时由 App.vue 调用：清掉上一个页面留下的错误。
 * 否则边界会「锁死」——一个页面渲染失败后，切到别的页面仍然只显示错误页，
 * 表现就是从某个坏页面开始「后面一路打不开」。
 */
function reset() {
  // 清理快捷入口的 ?new 参数时不要销毁刚刚打开的表单。
  if (error.value) retry()
}

defineExpose({ reset })
</script>

<template>
  <div :key="resetKey" class="h-full w-full">
    <div
      v-if="error"
      class="flex h-full min-h-[240px] w-full flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <div class="rounded-full bg-risk/14 p-3 text-risk">
        <svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        </svg>
      </div>
      <p class="text-[14px] font-medium text-ink-1">{{ message }}</p>
      <p class="max-w-[440px] break-words text-[12px] leading-relaxed text-ink-3">{{ error.message }}</p>
      <GlassButton size="sm" variant="secondary" @click="retry">重试</GlassButton>
    </div>
    <slot v-else />
  </div>
</template>
