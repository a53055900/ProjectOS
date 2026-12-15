<script setup lang="ts">
/** 待办中心：聚合系统待办，按优先级筛选、可跳转处理 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { useToast } from '@/composables/useToast'
import { dashboardService } from '@/services/dashboardService'
import { PRIORITY, labelOf, type Option } from '@/constants'
import type { Priority, TodoItem, TodoKind } from '@/models'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Package,
  Wrench,
  ArrowRight,
} from '@lucide/vue'

const router = useRouter()
const { ok } = useToast()

const todos = ref<TodoItem[]>([])
const loading = ref(true)
const filter = ref<'all' | Priority>('all')

const PRI_TONE = { high: 'risk', medium: 'warn', low: 'idle' } as const
const KIND_ICON: Record<TodoKind, any> = {
  projectDelay: AlertTriangle,
  taskDue: Clock,
  issueOpen: AlertTriangle,
  reportMissing: FileText,
  stockLow: Package,
  toolOverdue: Wrench,
  acceptancePending: CheckCircle2,
  delayPending: Clock,
}

const counts = computed(() => ({
  total: todos.value.length,
  high: todos.value.filter((t) => t.priority === 'high').length,
  medium: todos.value.filter((t) => t.priority === 'medium').length,
  low: todos.value.filter((t) => t.priority === 'low').length,
}))

const tabs = computed(() => [
  { value: 'all', label: '全部', badge: counts.value.total },
  { value: 'high', label: '高', badge: counts.value.high },
  { value: 'medium', label: '中', badge: counts.value.medium },
  { value: 'low', label: '低', badge: counts.value.low },
])

const filtered = computed(() =>
  filter.value === 'all' ? todos.value : todos.value.filter((t) => t.priority === filter.value),
)

onMounted(async () => {
  todos.value = await dashboardService.todos()
  loading.value = false
})

function go(t: TodoItem) {
  if (t.route) router.push(t.route)
  else ok('该待办暂无关联页面')
}
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 pb-6 sm:px-1">
    <PageHeader title="待办中心" subtitle="系统自动聚合的待处理事项" />

    <section class="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <GlassStat label="待办总数" :value="counts.total" unit="项" tone="accent" />
      <GlassStat label="高优先级" :value="counts.high" unit="项" tone="risk" />
      <GlassStat label="中优先级" :value="counts.medium" unit="项" tone="warn" />
      <GlassStat label="低优先级" :value="counts.low" unit="项" tone="idle" />
    </section>

    <GlassCard padding="sm" class="mb-3">
      <GlassSegmented v-model="filter" :options="tabs" size="sm" />
    </GlassCard>

    <GlassEmpty v-if="!filtered.length && !loading" text="恭喜，没有待办事项" hint="项目运行良好" />

    <div v-else class="grid gap-2.5">
      <button
        v-for="t in filtered"
        :key="t.id"
        type="button"
        class="flex items-start gap-3 rounded-[18px] bg-nv-1 p-3.5 text-left transition-colors hover:bg-nv-3"
        @click="go(t)"
      >
        <span class="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-[12px] bg-nv-2">
          <component :is="KIND_ICON[t.kind]" class="h-4 w-4" :style="{ color: PRIORITY.find((p: Option<Priority>) => p.value === t.priority)?.color }" :stroke-width="2" />
        </span>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <p class="truncate text-[13.5px] font-medium text-ink-1">{{ t.title }}</p>
            <GlassBadge :label="labelOf(PRIORITY, t.priority)" :tone="PRI_TONE[t.priority]" size="xs" />
          </div>
          <p class="mt-0.5 truncate text-[12px] text-ink-3">{{ t.desc }}</p>
        </div>
        <ArrowRight class="mt-1 h-4 w-4 shrink-0 text-ink-4" />
      </button>
    </div>
  </div>
</template>
