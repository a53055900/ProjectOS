<script setup lang="ts">
import { onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { runMigration, abortMigration, type MigrationProgress, type MigrationReport } from '@/services/migrationService'
import { connectionState } from '@/data/connection'

/**
 * 数据迁移卡片（架构 §6 P1 入口 · MIG-01..MIG-10）
 * 将本机浏览器 IndexedDB 的数据迁移到服务端；服务端按批幂等，
 * 中断后重跑自动续传（同 jobId + 确定性 batchId 去重回放）。
 */
const phase = ref<MigrationProgress | null>(null)
const report = ref<MigrationReport | null>(null)
const error = ref('')
const running = ref(false)

const busy = () => running.value || !!phase.value

async function start() {
  running.value = true
  error.value = ''
  report.value = null
  try {
    report.value = await runMigration((p) => (phase.value = p))
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    running.value = false
  }
}

function reset() {
  abortMigration()
  phase.value = null
  report.value = null
  error.value = ''
}

onMounted(() => {
  /* 挂载即显示上次未完成的迁移状态（由 localStorage jobId 判断） */ })
</script>

<template>
  <GlassCard title="数据迁移" subtitle="本机浏览器数据 → 服务器（迁移完成后多端共享）" class="mb-3">
    <div class="rounded-[16px] bg-nv-1 p-3.5">
      <p class="text-[12.5px] leading-relaxed text-ink-2">
        迁移按 T0–T5 依赖分层逐表进行，每批 500 条；中断后重新点击会从断点续传（服务端按批次幂等去重），
        不会产生重复数据。迁移完成后自动执行六项一致性校验。
      </p>

      <div v-if="connectionState === 'offline'" class="mt-2 text-[12.5px] text-warn">
        当前处于离线状态，无法迁移 —— 请先恢复与服务器的连接。
      </div>

      <div class="mt-3 flex flex-wrap items-center gap-2">
        <GlassButton variant="primary" :disabled="busy() || connectionState === 'offline'" @click="start">开始迁移</GlassButton>
        <GlassButton v-if="error || (report && !report.passed)" variant="secondary" @click="reset">重置迁移状态</GlassButton>
      </div>

      <!-- 进度 -->
      <div v-if="phase" class="mt-3">
        <div class="h-1.5 w-full overflow-hidden rounded-full bg-nv-3">
          <div
            class="h-full rounded-full bg-accent transition-all"
            :style="{ width: phase.total ? `${Math.min(100, (phase.done / phase.total) * 100)}%` : '4%' }"
          />
        </div>
        <p class="mt-1.5 text-[12px] text-ink-3">
          {{ phase.phase === 'data' ? `上传 ${phase.table ?? ''}（${phase.tier ?? ''} 层）` : '' }}
          {{ phase.done }} / {{ phase.total }} 条
        </p>
      </div>

      <!-- 报告 -->
      <div v-if="report" class="mt-3 rounded-[12px] p-3" :class="report.passed ? 'bg-ok/10' : 'bg-risk/10'">
        <p class="text-[13px] font-medium" :class="report.passed ? 'text-ok' : 'text-risk'">
          {{ report.passed ? '迁移完成，六项校验全部通过' : '迁移完成，但存在未通过的校验项' }}
        </p>
        <ul class="mt-2 space-y-1">
          <li v-for="c in report.checks" :key="c.name" class="flex items-center gap-2 text-[12px]">
            <span :class="c.passed ? 'text-ok' : 'text-risk'">{{ c.passed ? '✓' : '✗' }}</span>
            <span class="text-ink-2">{{ c.name }}</span>
            <span v-if="!c.passed && c.detail" class="text-ink-4">{{ c.detail }}</span>
          </li>
        </ul>
      </div>

      <p v-if="error" class="mt-3 rounded-[12px] bg-risk/10 p-3 text-[12.5px] text-risk">
        迁移中断：{{ error }}（可重新点击继续，已完成批次不会重复）
      </p>
    </div>
  </GlassCard>
</template>
