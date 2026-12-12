<script setup lang="ts">
/** 应用根：环境光背景 + 路由出口（全局错误边界兜底，防白屏） */
import { onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ErrorBoundary from '@/components/common/ErrorBoundary.vue'
import ForcePasswordChange from '@/components/auth/ForcePasswordChange.vue'
import { loadServerSession } from '@/data/serverSession'

/* 初始弱口令（如 1234）：后端已把业务接口全部 403，这里弹不可关闭的改密框，
   放在应用真正的挂载根上，任何路由 / 连接门界面都会被覆盖住。 */
const forcePassword = ref(false)

/* 错误边界必须随路由复位：某一页渲染炸掉后，用户切到别的页面应当能正常打开，
   而不是被上一页的错误页困住（线上表现为「从结算页开始后面一路打不开」）。 */
const route = useRoute()
const boundary = ref<InstanceType<typeof ErrorBoundary> | null>(null)
watch(
  () => route.fullPath,
  () => boundary.value?.reset(),
)

onMounted(async () => {
  try {
    const session = await loadServerSession()
    forcePassword.value = Boolean(session?.weakPassword)
  } catch { /* 会话读取失败交给外层登录跳转 */ }
})
</script>

<template>
  <div class="relative h-full w-full">
    <div class="app-ambient" />
    <div class="app-noise" />
    <RouterView v-slot="{ Component }">
      <ErrorBoundary ref="boundary">
        <component :is="Component" />
      </ErrorBoundary>
    </RouterView>
    <ForcePasswordChange :open="forcePassword" />
  </div>
</template>
