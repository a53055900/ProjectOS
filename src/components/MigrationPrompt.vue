<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import GlassButton from '@/components/glass/GlassButton.vue'
import { serverIsEmpty, localHasData } from '@/services/migrationService'

/**
 * 迁移自动提示（架构 §6 P0 入口 · MIG-02）
 * 触发条件：服务端可达且业务表全空、本地有数据、且用户未关闭过提示。
 * 仅提示一次（关闭态落 localStorage），绝不自动迁移。
 */
const PROMPT_KEY = 'projectos.migration.promptDismissed'
const visible = ref(false)
const router = useRouter()

onMounted(async () => {
  try {
    if (localStorage.getItem(PROMPT_KEY)) return
    const [empty, has] = await Promise.all([serverIsEmpty(), localHasData()])
    visible.value = empty && has
  } catch {
    /* 探测失败不提示 */
  }
})

function dismiss() {
  visible.value = false
  localStorage.setItem(PROMPT_KEY, '1')
}

function go() {
  dismiss()
  void router.push('/settings')
}
</script>

<template>
  <Transition name="glass-in">
    <div v-if="visible" class="lg-migration-prompt glass" role="alert">
      <div class="min-w-0 flex-1">
        <p class="text-[13px] font-medium text-ink-1">检测到本机有历史数据，服务器尚为空</p>
        <p class="mt-0.5 text-[12px] text-ink-3">是否迁移到服务器？迁移后多端共享，随时可在设置页操作。</p>
      </div>
      <div class="flex flex-none items-center gap-2">
        <GlassButton size="xs" variant="secondary" @click="dismiss">暂不</GlassButton>
        <GlassButton size="xs" variant="primary" @click="go">去迁移</GlassButton>
      </div>
    </div>
  </Transition>
</template>
