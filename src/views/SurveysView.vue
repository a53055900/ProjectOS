<script setup lang="ts">
/** 现场勘察（全局版）：跨项目勘察记录总览，点击进入项目勘察 Tab */
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { surveyService } from '@/services/surveyService'
import { useAppStore } from '@/stores/app'
import type { Survey } from '@/models'
import { Binoculars, Plus } from '@lucide/vue'

const router = useRouter()
const app = useAppStore()
const list = ref<Survey[]>([])
const loading = ref(true)

function projName(id: string) {
  return app.projects.find((p) => p.id === id)?.name ?? '未知项目'
}

onMounted(async () => {
  list.value = await surveyService.list()
  loading.value = false
})
</script>

<template>
  <div class="page-surface anim-in">
    <GlassCard padding="lg" class="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="t-display flex items-center gap-1.5 text-[18px] font-semibold text-ink-1">
          <Binoculars class="h-4.5 w-4.5 text-accent" />现场勘察
        </h1>
        <p class="mt-1 text-[12.5px] text-ink-3">跨项目勘察记录 · 勘察完成可一键生成施工准备任务与材料清单</p>
      </div>
      <GlassButton variant="primary" size="sm" @click="router.push('/projects/' + app.settings.currentProjectId + '?tab=survey')"><Plus class="h-4 w-4" />进入当前项目</GlassButton>
    </GlassCard>

    <GlassEmpty v-if="loading || !list.length" text="暂无勘察记录" hint="进入项目详情 → 勘察 登记第一次现场勘察" />

    <div v-else class="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
      <GlassCard
        v-for="s in list"
        :key="s.id"
        hover
        press
        class="cursor-pointer"
        @click="router.push(`/projects/${s.projectId}?tab=survey`)"
      >
        <div class="flex items-center justify-between gap-2">
          <GlassBadge
            :label="s.status === 'approved' ? '已确认' : s.status === 'submitted' ? '已提交' : '草稿'"
            size="xs"
            :tone="s.status === 'approved' ? 'ok' : 'idle'"
          />
          <span v-if="s.generated" class="text-[10.5px] text-accent">已生成准备</span>
        </div>
        <p class="mt-2 truncate text-[14px] font-semibold text-ink-1">{{ projName(s.projectId) }}</p>
        <p class="t-num mt-1 text-[11.5px] text-ink-4">勘察日期 {{ s.date }} · {{ s.surveyors }}</p>
        <p class="mt-1.5 text-[12px] text-ink-3">点位 {{ s.pointCount ?? '—' }} · 初步材料 {{ s.materials.length }} 项</p>
      </GlassCard>
    </div>
  </div>
</template>
