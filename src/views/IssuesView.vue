<script setup lang="ts">
/** 问题中心：发现 → 分配 → 处理 → 验证 → 关闭 */
import { computed, onMounted, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassStat from '@/components/glass/GlassStat.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import IssueForm from '@/components/forms/IssueForm.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useNewIntent } from '@/composables/useNewIntent'
import { issueService } from '@/services/issueService'
import { ISSUE_STATUS, PRIORITY, labelOf } from '@/constants'
import { daysBetween, fmtDate, relativeDay } from '@/utils'
import type { Issue } from '@/models'
import { ArrowRight, Pencil, Plus, Search, Trash2, TriangleAlert } from '@lucide/vue'
import { cmpText } from '@/utils/sort'
import { confirmAction } from '@/composables/useConfirm'

const app = useAppStore()
const { empName, projName, projOptions } = useLookups()
const toast = useToast()

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})

const keyword = ref('')
const statusFilter = ref<string>('')
const issues = ref<Issue[]>([])
const stats = ref<{ total: number; byStatus: Record<string, number>; avgDays: number }>({
  total: 0,
  byStatus: {},
  avgDays: 0,
})
const loading = ref(false)

const PROJ_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const STATUS_OPTS = computed(() => [{ value: '', label: '全部状态' }, ...ISSUE_STATUS.map((s) => ({ value: s.value, label: s.label }))])

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return issues.value.filter((i) => {
    const okP = pid.value === '' || i.projectId === pid.value
    const okS = statusFilter.value === '' || i.status === statusFilter.value
    const okK = !k || [i.title, i.description, i.solution, i.category].some((v) => (v ?? '').toLowerCase().includes(k))
    return okP && okS && okK
  })
})

async function load() {
  loading.value = true
  const [list, s] = await Promise.all([issueService.list(), issueService.stats()])
  issues.value = list.sort((a, b) => cmpText(b.foundAt, a.foundAt))
  stats.value = s
  loading.value = false
}
onMounted(load)

/* 从工作台 / 快捷新增跳转过来时直接打开提交问题表单（/issues?new=1） */
useNewIntent({ '1': openNew })

/* ----------------------------- 状态流转 ----------------------------- */
const FLOW: Record<string, string> = {
  open: '分配处理',
  processing: '提交验证',
  verifying: '验证关闭',
  closed: '已关闭',
}
async function advance(i: Issue) {
  if (i.status === 'closed') return
  await issueService.advance(i.id)
  toast.ok('已推进问题状态', i.title)
  await load()
}

/* ----------------------------- 新增 / 编辑 ----------------------------- */
const open = ref(false)
const editing = ref<Partial<Issue> | null>(null)
function openNew() {
  editing.value = { projectId: pid.value || '', priority: 'medium', status: 'open', photoIds: [], attachmentIds: [] }
  open.value = true
}
function openEdit(i: Issue) {
  editing.value = { ...i }
  open.value = true
}
const issueForm = ref<InstanceType<typeof IssueForm> | null>(null)

async function save() {
  const f = editing.value
  if (!f || !issueForm.value?.validate()) {
    toast.warn('请完善必填项')
    return
  }
  const { id, createdAt, updatedAt, ...rest } = f as Issue
  if (id) {
    await issueService.update(id, rest)
    toast.ok('已保存', f.title)
  } else {
    await issueService.create(rest as Omit<Issue, 'id' | 'createdAt' | 'updatedAt'>)
    toast.ok('已提交问题', f.title)
  }
  open.value = false
  await load()
}
async function remove(i: Issue) {
  if (!(await confirmAction({
    title: '删除问题',
    message: `问题「${i.title}」会被删除，不可撤销。`,
    tone: 'danger',
  }))) return
  await issueService.remove(i.id)
  toast.ok('已删除', i.title)
  await load()
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="问题中心" :subtitle="`${stats.total} 个问题 · 平均 ${stats.avgDays} 天闭环`">
      <template #actions>
        <GlassButton variant="primary" size="sm" @click="openNew">
          <Plus class="h-4 w-4" :stroke-width="2.4" />提交问题
        </GlassButton>
      </template>
    </PageHeader>

    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <GlassStat label="待处理" :value="stats.byStatus.open ?? 0" unit="个" tone="risk" hint="需立即分配" />
      <GlassStat label="处理中" :value="stats.byStatus.processing ?? 0" unit="个" tone="warn" hint="正在解决" />
      <GlassStat label="待验证" :value="stats.byStatus.verifying ?? 0" unit="个" tone="accent" hint="等待确认" />
      <GlassStat label="已关闭" :value="stats.byStatus.closed ?? 0" unit="个" tone="ok" hint="已完成闭环" />
    </div>

    <GlassCard padding="sm" class="mb-3 mt-3">
      <GlassInput v-model="keyword" size="sm" type="search" placeholder="搜索问题名称 / 描述 / 处理方案" class="w-full sm:max-w-[320px]">
        <template #icon><Search class="h-4 w-4" /></template>
      </GlassInput>
      <div class="mt-2 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
        <GlassInput v-model="statusFilter" :options="STATUS_OPTS" size="sm" class="w-full sm:hidden" />
        <div class="hidden sm:block">
          <GlassSegmented v-model="statusFilter" :options="STATUS_OPTS" size="sm" />
        </div>
        <GlassInput v-model="pid" :options="PROJ_OPTS" size="sm" class="col-span-2 w-full sm:col-span-1 sm:max-w-[240px]" />
      </div>
    </GlassCard>

    <GlassEmpty v-if="!loading && !filtered.length" text="暂无问题" hint="点击右上角「提交问题」登记现场问题" />

    <div v-else class="space-y-2.5">
      <div
        v-for="i in filtered"
        :key="i.id"
        class="glass glass-hover rounded-[20px] p-4"
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <TriangleAlert
                class="h-4 w-4 shrink-0"
                :style="{ color: PRIORITY.find((p) => p.value === i.priority)?.color }"
              />
              <span class="text-[14px] font-medium text-ink-1">{{ i.title }}</span>
              <GlassBadge :label="labelOf(ISSUE_STATUS, i.status)" :tone="ISSUE_STATUS.find((s) => s.value === i.status)?.tone" size="xs" dot />
              <GlassBadge :label="`${labelOf(PRIORITY, i.priority)}优先`" :tone="PRIORITY.find((p) => p.value === i.priority)?.tone" size="xs" />
            </div>
            <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-4">
              <span>{{ projName(i.projectId) }}</span>
              <span>发现人：{{ empName(i.finderId) }}</span>
              <span>责任人：{{ empName(i.ownerId ?? '') }}</span>
              <span class="t-num">发现于 {{ fmtDate(i.foundAt) }}（{{ relativeDay(i.foundAt) }}）</span>
              <span v-if="i.solvedAt" class="t-num text-ok">闭环 {{ daysBetween(i.foundAt, i.solvedAt) }} 天</span>
            </div>
            <p class="mt-2 line-clamp-2 text-[12px] leading-relaxed text-ink-2">{{ i.description }}</p>
            <p v-if="i.solution" class="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-ink-3">
              <span class="text-ink-4">处理方案：</span>{{ i.solution }}
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <GlassButton v-if="i.status !== 'closed'" size="xs" variant="secondary" @click="advance(i)">
              {{ FLOW[i.status] }}<ArrowRight class="h-3.5 w-3.5" />
            </GlassButton>
            <GlassButton size="xs" variant="ghost" icon-only @click="openEdit(i)">
              <template #icon><Pencil class="h-3.5 w-3.5" /></template>
            </GlassButton>
            <button
              type="button"
              class="focus-ring grid h-9 w-9 place-items-center rounded-full text-ink-3 transition-colors hover:bg-risk/12 hover:text-risk"
              title="删除"
              @click="remove(i)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <GlassSheet :open="open" :title="editing?.id ? '编辑问题' : '提交问题'" subtitle="发现问题 → 分配 → 处理 → 验证 → 关闭" @close="open = false">
      <IssueForm ref="issueForm" v-model="editing" :project-id="pid" />
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>
