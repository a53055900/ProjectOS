<script setup lang="ts">
/** 项目问题：发现 → 分配 → 处理 → 验证 → 关闭 */
import { onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import IssueForm from '@/components/forms/IssueForm.vue'
import { issueService } from '@/services/issueService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { ISSUE_STATUS, PRIORITY, labelOf, type Option } from '@/constants'
import type { Issue, IssueStatus, Priority, Project } from '@/models'
import { ArrowRight, Pencil, Plus } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const { empName, empOf } = useLookups()
const toast = useToast()

const issues = ref<Issue[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const sheetOpen = ref(false)
const editing = ref<Partial<Issue> | null>(null)

async function load() {
  loading.value = true
  error.value = null
  try {
  issues.value = await issueService.byProject(props.projectId)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function openCreate() {
  editing.value = { projectId: props.projectId }
  sheetOpen.value = true
}
function openEdit(i: Issue) {
  editing.value = { ...i }
  sheetOpen.value = true
}

const issueForm = ref<InstanceType<typeof IssueForm> | null>(null)

async function save() {
  const v = editing.value
  if (!v || !issueForm.value?.validate()) {
    toast.warn('请完善必填项')
    return
  }
  if (v.id) {
    const { id, ...rest } = v as Issue
    await issueService.update(id, rest as Partial<Issue>)
    toast.ok('问题已更新')
  } else {
    await issueService.create({
      title: v.title,
      projectId: props.projectId,
      finderId: v.finderId ?? '',
      ownerId: v.ownerId,
      priority: v.priority ?? 'medium',
      status: v.status ?? 'open',
      foundAt: v.foundAt ?? new Date().toISOString().slice(0, 10),
      description: v.description ?? '',
      solution: v.solution,
      photoIds: [],
      attachmentIds: [],
    } as Omit<Issue, 'id' | 'createdAt' | 'updatedAt'>)
    toast.ok('问题已提交')
  }
  sheetOpen.value = false
  await load()
}

async function advance(i: Issue) {
  await issueService.advance(i.id)
  toast.ok('状态已推进', labelOf(ISSUE_STATUS, i.status))
  await load()
}

const statusOpt = (s: IssueStatus) => ISSUE_STATUS.find((o: Option<IssueStatus>) => o.value === s) ?? ISSUE_STATUS[0]!
const PRIORITY_TONE = { high: 'risk', medium: 'warn', low: 'idle' } as const

const FLOW: IssueStatus[] = ['open', 'processing', 'verifying', 'closed']
function flowIndex(s: IssueStatus) {
  return FLOW.indexOf(s)
}
</script>

<template>
  <GlassCard padding="lg">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">问题跟踪</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">
            {{ issues.length }} 条 · 未关闭 {{ issues.filter((i) => i.status !== 'closed').length }} 条
          </p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate">
          <Plus class="h-4 w-4" :stroke-width="2.4" />提交问题
        </GlassButton>
      </div>
    </template>

    <GlassEmpty v-if="!loading && !issues.length" text="暂无问题" hint="现场发现问题可随时登记" />

    <ul v-else class="space-y-2.5">
      <li
        v-for="i in issues"
        :key="i.id"
        class="rounded-[18px] bg-nv-1 p-4 transition-colors hover:bg-nv-3"
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[13.5px] font-medium text-ink-1">{{ i.title }}</span>
              <GlassBadge :label="statusOpt(i.status).label" :tone="statusOpt(i.status).tone" size="xs" />
              <GlassBadge :label="labelOf(PRIORITY, i.priority) + '优先'" :tone="PRIORITY_TONE[i.priority as Priority]" size="xs" :dot="false" />
            </div>
            <p class="mt-1.5 text-[12.5px] leading-relaxed text-ink-3">{{ i.description }}</p>
            <p v-if="i.solution" class="mt-1.5 rounded-[12px] bg-ok/10 px-2.5 py-1.5 text-[12px] text-ok">
              处理方案：{{ i.solution }}
            </p>

            <!-- 状态流转 -->
            <div class="mt-3 flex items-center gap-1.5">
              <template v-for="(s, idx) in FLOW" :key="s">
                <span
                  class="rounded-full px-2 py-0.5 text-[10.5px] transition-colors"
                  :style="{
                    background: idx <= flowIndex(i.status) ? statusOpt(i.status).color + '2E' : 'var(--color-nv-2)',
                    color: idx <= flowIndex(i.status) ? statusOpt(i.status).color : 'var(--color-ink-4)',
                  }"
                >
                  {{ labelOf(ISSUE_STATUS, s) }}
                </span>
                <ArrowRight v-if="idx < FLOW.length - 1" class="h-3 w-3 text-ink-4" />
              </template>
            </div>

            <div class="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-ink-4">
              <span class="inline-flex items-center gap-1.5">
                <GlassAvatar :name="empName(i.finderId)" :hue="empOf(i.finderId)?.avatarHue ?? 210" :size="18" :ring="false" />
                发现 {{ empName(i.finderId) }}
              </span>
              <span class="t-num">发现于 {{ i.foundAt }}</span>
              <span v-if="i.solvedAt" class="t-num text-ok">解决于 {{ i.solvedAt }}</span>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <GlassButton v-if="i.status !== 'closed'" size="xs" variant="secondary" @click="advance(i)">推进</GlassButton>
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
              @click="openEdit(i)"
            >
              <Pencil class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </li>
    </ul>
  </GlassCard>

  <GlassSheet :open="sheetOpen" :title="editing?.id ? '编辑问题' : '提交问题'" :subtitle="project.name" size="auto" @close="sheetOpen = false">
    <IssueForm ref="issueForm" v-model="editing" :project-id="projectId" />
    <template #footer>
      <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
      <GlassButton variant="primary" @click="save">保存</GlassButton>
    </template>
  </GlassSheet>
</template>
