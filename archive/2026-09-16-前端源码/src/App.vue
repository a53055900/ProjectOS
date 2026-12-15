<script setup lang="ts">
/** 应用根：环境光背景 + 路由出口（全局错误边界兜底，防白屏） */
import ErrorBoundary from '@/components/common/ErrorBoundary.vue'
</script>

<template>
  <div class="relative h-full w-full">
    <div class="app-ambient" />
    <div class="app-noise" />
    <RouterView v-slot="{ Component }">
      <ErrorBoundary>
        <component :is="Component" />
      </ErrorBoundary>
    </RouterView>
  </div>
</template>
