<script setup lang="ts">
/** 项目延期台账（P2）：申请 → 审批 → 自动顺延计划完成日 */
import { computed, onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { delayService } from '@/services/delayService'
import { useToast } from '@/composables/useToast'
import { useFormValidation, required } from '@/composables/useFormValidation'
import type { DelayReason, DelayResponsible, DelayStatus, Project, ProjectDelay } from '@/models'
import { Check, Plus, Trash2, X } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const toast = useToast()

const list = ref<ProjectDelay[]>([])
const loading = ref(true)
const open = ref(false)
const approving = ref<ProjectDelay | null>(null)
const approveNote = ref('')
const form = ref<Partial<ProjectDelay>>({})

const { errors: delayErr, markTouched: delayTouch, validate: validateDelay } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)?.[k],
  { expectEndDate: [required('延期至日期')], reason: [required('延期原因')] },
)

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
  { value: 'rejected', label: '已驳回' },
]
const label = (arr: { value: string; label: string }[], v?: string) => arr.find((x) => x.value === v)?.label ?? v ?? '-'
const toneOf = (s: DelayStatus) => (s === 'approved' ? 'ok' : s === 'rejected' ? 'risk' : 'warn')

const summary = computed(() => {
  const approved = list.value.filter((d) => d.status === 'approved')
  return {
    count: list.value.length,
    pending: list.value.filter((d) => d.status === 'pending').length,
    approvedDays: approved.reduce((a, d) => a + d.days, 0),
  }
})

async function load() {
  loading.value = true
  list.value = await delayService.byProject(props.projectId)
  loading.value = false
}
onMounted(load)

function diffDays(a: string, b: string) {
  return Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000))
}

function openCreate() {
  const plan = props.project.endDate
  const expect = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
  form.value = {
    projectId: props.projectId,
    planEndDate: plan,
    expectEndDate: expect,
    days: diffDays(plan, expect),
    reason: 'construction',
    responsible: 'ours',
    status: 'pending',
    attachmentIds: [],
  }
  open.value = true
}

function onExpect(v: string) {
  form.value = { ...form.value, expectEndDate: v, days: diffDays(form.value.planEndDate ?? '', v) }
}

async function save() {
  const v = form.value
  if (!validateDelay()) {
    toast.warn('请完善必填项')
    return
  }
  const payload = { ...v } as Omit<ProjectDelay, 'id' | 'createdAt' | 'updatedAt'>
  if (v.id) await delayService.update(v.id, payload)
  else await delayService.create(payload)
  toast.ok('延期申请已保存')
  open.value = false
  await load()
}

function openApprove(d: ProjectDelay) {
  approving.value = d
  approveNote.value = ''
}

async function approve(d: ProjectDelay, ok: boolean) {
  if (ok) await delayService.approve(d.id, '项目经理', approveNote.value || undefined)
  else await delayService.reject(d.id, '项目经理', approveNote.value || undefined)
  toast.ok(ok ? '已批准，计划完成日已顺延' : '已驳回')
  approving.value = null
  await load()
}

async function remove(d: ProjectDelay) {
  await delayService.remove(d.id)
  await load()
}
</script>

<template>
  <div class="space-y-3">
    <GlassCard padding="lg">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">延期管理</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">
            共 {{ summary.count }} 条 · 待审批 {{ summary.pending }} · 已批准顺延
            {{ summary.approvedDays }} 天
          </p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate()"><Plus class="h-4 w-4" />申请延期</GlassButton>
      </div>

      <GlassEmpty v-if="loading || !list.length" text="暂无延期记录" />

      <ul v-else class="space-y-2">
        <li v-for="d in list" :key="d.id" class="rounded-[16px] bg-nv-1 p-3.5">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <GlassBadge :label="label(STATUS, d.status)" size="xs" :tone="toneOf(d.status)" />
                <GlassBadge :label="label(REASON, d.reason)" size="xs" />
                <GlassBadge :label="`责任：${label(RESP, d.responsible)}`" size="xs" :dot="false" />
                <span class="text-[13.5px] font-medium text-ink-1">顺延 {{ d.days }} 天</span>
              </div>
              <p class="t-num mt-1 text-[11.5px] text-ink-4">
                原计划 {{ d.planEndDate }} → 延期至 {{ d.expectEndDate }}
              </p>
              <p v-if="d.description" class="mt-1.5 text-[12.5px] text-ink-2">{{ d.description }}</p>
              <p v-if="d.approvedAt" class="mt-1 text-[12px] text-accent">
                审批：{{ d.approver }} · {{ d.approveNote ?? '已通过' }}（{{ d.approvedAt.slice(0, 10) }}）
              </p>
            </div>
            <div class="flex items-center gap-1">
              <template v-if="d.status === 'pending'">
                <GlassButton size="sm" tone="ok" @click="openApprove(d)"><Check class="h-3.5 w-3.5" />批准</GlassButton>
                <GlassButton size="sm" tone="risk" @click="approve(d, false)"><X class="h-3.5 w-3.5" />驳回</GlassButton>
              </template>
              <button class="rounded-full p-1.5 text-ink-3 hover:bg-risk/10 hover:text-risk" @click="remove(d)">
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </li>
      </ul>
    </GlassCard>

    <GlassModal :open="open" title="申请延期" width="620px" @close="open = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="原计划完成日">
          <GlassInput :model-value="form.planEndDate" type="date" disabled
            @update:model-value="form = { ...form, planEndDate: String($event ?? '') }" />
        </GlassField>
        <GlassField label="延期至（新计划完成日）" required :error="delayErr.expectEndDate">
          <GlassInput :model-value="form.expectEndDate" type="date" @update:model-value="onExpect(String($event ?? ''))" @blur="delayTouch('expectEndDate')" />
        </GlassField>
        <GlassField label="延期天数">
          <GlassInput :model-value="String(form.days ?? 0)" disabled />
        </GlassField>
        <GlassField label="延期原因" required :error="delayErr.reason">
          <GlassInput :model-value="form.reason" :options="REASON" @update:model-value="form = { ...form, reason: $event as DelayReason }" @blur="delayTouch('reason')" />
        </GlassField>
        <GlassField label="责任方">
          <GlassInput :model-value="form.responsible" :options="RESP" @update:model-value="form = { ...form, responsible: $event as DelayResponsible }" />
        </GlassField>
        <GlassField label="申请人">
          <GlassInput :model-value="form.applicantName" @update:model-value="form = { ...form, applicantName: String($event ?? '') }" />
        </GlassField>
        <GlassField label="延期说明" :span="2">
          <GlassInput :model-value="form.description" type="textarea" :rows="2" @update:model-value="form = { ...form, description: String($event ?? '') }" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">提交申请</GlassButton>
      </template>
    </GlassModal>

    <GlassModal :open="!!approving" title="审批延期" width="520px" @close="approving = null">
      <p class="text-[13px] text-ink-2">
        申请将计划完成日由 <b class="t-num text-ink-1">{{ approving?.planEndDate }}</b> 顺延至
        <b class="t-num text-ink-1">{{ approving?.expectEndDate }}</b>（{{ approving?.days }} 天）。
      </p>
      <GlassField label="审批意见" class="mt-3">
        <GlassInput v-model="approveNote" type="textarea" :rows="2" placeholder="可选" />
      </GlassField>
      <template #footer>
        <GlassButton variant="ghost" @click="approving = null">取消</GlassButton>
        <GlassButton tone="risk" @click="approving && approve(approving, false)">驳回</GlassButton>
        <GlassButton tone="ok" @click="approving && approve(approving, true)">批准</GlassButton>
      </template>
    </GlassModal>
  </div>
</template>
