<script setup lang="ts">
/** 未知地址兜底页：直接重定向回首页会让人以为"点错了但没反应"，这里明确告诉发生了什么 */
import { useRoute, useRouter } from 'vue-router'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { ArrowLeft, Home, Search } from '@lucide/vue'

const route = useRoute()
const router = useRouter()

function back() {
  if (window.history.length > 1) router.back()
  else router.replace('/')
}
</script>

<template>
  <div class="mx-auto w-full max-w-[560px] py-10">
    <GlassCard padding="lg">
      <GlassEmpty text="这个地址没有内容" :hint="`找不到 ${route.fullPath}，可能是链接过期或地址输错了`">
        <div class="mt-3 flex flex-wrap items-center justify-center gap-2">
          <GlassButton size="sm" @click="router.replace('/')">
            <Home class="h-4 w-4" />回到工作台
          </GlassButton>
          <GlassButton size="sm" variant="ghost" @click="back">
            <ArrowLeft class="h-4 w-4" />返回上一页
          </GlassButton>
        </div>
        <p class="mt-4 flex items-center gap-1.5 text-[12px] text-ink-4">
          <Search class="h-3.5 w-3.5" />想找具体项目，可以回到工作台用搜索框定位
        </p>
      </GlassEmpty>
    </GlassCard>
  </div>
</template>