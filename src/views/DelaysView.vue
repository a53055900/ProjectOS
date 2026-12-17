<script setup lang="ts">
/** 延期中心：全公司延期台账（P2） */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import { delayService } from '@/services/delayService'
import { projectService } from '@/services/projectService'
import { useToast } from '@/composables/useToast'
import type { DelayReason, DelayResponsible, DelayStatus, ProjectDelay } from '@/models'
import { cmpText } from '@/utils/sort'

const router = useRouter()
const toast = useToast()
const list = ref<ProjectDelay[]>([])
const projName = ref<Record<string, string>>({})
const loading = ref(true)
const filter = ref<'all' | DelayStatus>('all')

const REASON: { value: DelayReason; label: string }[] = [
  { value: 'customer', label: '客户原因' },
  { value: 'material', label: '材料原因' },
  { value: 'construction', label: '施工原因' },
  { value: 'weather', label: '天气原因' },
  { value: 'power', label: '供电/网络' },
  { value: 'design', label: '设计变更' },
  { value: 'coordination', label: '协调原因' },
  { value: 'other', label: '其他原因' },
]
const RESP: { value: DelayResponsible; label: string }[] = [
  { value: 'client', label: '甲方' },
  { value: 'ours', label: '我方' },
  { value: 'thirdparty', label: '第三方' },
]
const STATUS: { value: DelayStatus; label: string }[] = [
  { value: 'pending', label: '待审批' },
  { value: 'approved', label: '已批准' },
  { value: 'revoked', label: '已作废' },
  { value: 'rejected', label: '已驳回' },
]
const label = (arr: { value: string; label: string }[], v?: string) => arr.find((x) => x.value === v)?.label ?? v ?? '-'

async function load() {
  loading.value = true
  const [items, projects] = await Promise.all([delayService.list(), projectService.list()])
  list.value = items.sort((a, b) => cmpText(b.createdAt, a.createdAt))
  projName.value = Object.fromEntries(projects.map((p) => [p.id, p.name]))
  loading.value = false
}
onMounted(load)

const filters = [
  { value: 'all', label: '全部' },
  ...STATUS,
]
const shown = computed(() => (filter.value === 'all' ? list.value : list.value.filter((d) => d.status === filter.value)))
const pendingCount = computed(() => list.value.filter((d) => d.status === 'pending').length)
const approvedDays = computed(() => list.value.filter((d) => d.status === 'approved').reduce((a, d) => a + d.days, 0))

async function approve(d: ProjectDelay, ok: boolean) {
  if (ok) await delayService.approve(d.id, '项目经理')
  else await delayService.reject(d.id, '项目经理')
  toast.ok(ok ? '已批准' : '已驳回')
  await load()
}

function openProject(id: string) {
  router.push(`/projects/${id}?tab=delay`)
}
</script>

<template>
  <div class="mx-auto max-w-5xl px-4 py-5">
    <PageHeader title="延期中心" :subtitle="`全公司延期台账 · 待审批 ${pendingCount} · 已批准顺延 ${approvedDays} 天`" />

    <GlassSegmented v-model="filter" :options="filters" class="mb-3" />

    <GlassSkeleton v-if="loading" class="h-40" />
    <GlassEmpty v-else-if="!shown.length" text="暂无延期记录" />

    <div v-else class="space-y-2">
      <GlassCard v-for="d in shown" :key="d.id" padding="md" hover @click="openProject(d.projectId)">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <GlassBadge :label="label(STATUS, d.status)" size="xs" :tone="d.status === 'approved' ? 'ok' : d.status === 'rejected' ? 'risk' : d.status === 'revoked' ? 'idle' : 'warn'" />
              <GlassBadge :label="label(REASON, d.reason)" size="xs" />
              <GlassBadge :label="`责任：${label(RESP, d.responsible)}`" size="xs" :dot="false" />
              <span class="text-[13.5px] font-medium text-ink-1">{{ projName[d.projectId] ?? d.projectId }}</span>
            </div>
            <p class="t-num mt-1 text-[12px] text-ink-4">
              原计划 {{ d.planEndDate }} → 延期至 {{ d.expectEndDate }} · 顺延 {{ d.days }} 天
            </p>
            <p v-if="d.description" class="mt-1 text-[12.5px] text-ink-2">{{ d.description }}</p>
          </div>
          <div v-if="d.status === 'pending'" class="flex items-center gap-1" @click.stop>
            <GlassButton size="sm" tone="ok" @click="approve(d, true)">批准</GlassButton>
            <GlassButton size="sm" tone="risk" @click="approve(d, false)">驳回</GlassButton>
          </div>
        </div>
      </GlassCard>
    </div>
  </div>
</template>
