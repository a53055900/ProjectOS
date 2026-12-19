<script setup lang="ts">
/** 项目延期台账（P2）：申请 → 审批 → 自动顺延计划完成日，已批准可作废回退 */
import { computed, onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { delayService, dayGap } from '@/services/delayService'
import { projectService } from '@/services/projectService'
import { useToast } from '@/composables/useToast'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { addDays } from '@/utils'
import type { DelayReason, DelayResponsible, DelayStatus, Project, ProjectDelay } from '@/models'
import { Check, Plus, RotateCcw, Trash2, X } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const toast = useToast()

/** 项目保存本地副本：审批 / 作废都会改项目结束日，父组件传进来的对象可能已过期 */
const project = ref<Project>(props.project)
const list = ref<ProjectDelay[]>([])
const loading = ref(true)
const open = ref(false)
const approving = ref<ProjectDelay | null>(null)
const approveNote = ref('')
const revoking = ref<ProjectDelay | null>(null)
const revokeNote = ref('')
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
  { value: 'revoked', label: '已作废' },
]
const label = (arr: { value: string; label: string }[], v?: string) => arr.find((x) => x.value === v)?.label ?? v ?? '-'
const toneOf = (s: DelayStatus) => (s === 'approved' ? 'ok' : s === 'rejected' ? 'risk' : s === 'revoked' ? 'idle' : 'warn')

/** 表单里顺延天数：允许负数，负数当场提示，不再被吞成 0 */
const draftDays = computed(() => {
  const plan = String(form.value.planEndDate ?? '')
  const expect = String(form.value.expectEndDate ?? '')
  if (!plan || !expect) return 0
  return dayGap(plan, expect)
})
const draftInvalid = computed(() => Boolean(form.value.expectEndDate) && draftDays.value <= 0)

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
  const [rows, fresh] = await Promise.all([
    delayService.byProject(props.projectId),
    projectService.get(props.projectId).catch(() => undefined),
  ])
  list.value = rows
  if (fresh) project.value = fresh
  loading.value = false
}
onMounted(load)

function openCreate() {
  const plan = project.value.endDate
  if (!plan) {
    toast.warn('项目还没有计划完成日', '先到「概况」里填写计划起止日期，再来申请延期')
    return
  }
  if (list.value.some((d) => d.status === 'pending')) {
    toast.warn('已有一条待审批的延期', '同一项目同时只允许一条待审批，避免两条互相覆盖')
    return
  }
  const expect = addDays(plan, 7)
  form.value = {
    projectId: props.projectId,
    planEndDate: plan,
    expectEndDate: expect,
    days: dayGap(plan, expect),
    reason: 'construction',
    responsible: 'ours',
    status: 'pending',
    attachmentIds: [],
  }
  open.value = true
}

function onExpect(v: string) {
  form.value = { ...form.value, expectEndDate: v, days: dayGap(String(form.value.planEndDate ?? ''), v) }
}

async function save() {
  const v = form.value
  if (!validateDelay()) {
    toast.warn('请完善必填项')
    return
  }
  if (draftInvalid.value) {
    toast.warn('延期至必须晚于当前计划完成日', `当前计划完成日 ${v.planEndDate}，请选择更晚的日期`)
    return
  }
  const payload = { ...v, days: draftDays.value } as Omit<ProjectDelay, 'id' | 'createdAt' | 'updatedAt'>
  try {
    if (v.id) await delayService.update(v.id, payload)
    else await delayService.create(payload)
    toast.ok('延期申请已保存', `顺延 ${draftDays.value} 天，待审批`)
    open.value = false
    await load()
  } catch (e) {
    toast.warn('保存失败', e instanceof Error ? e.message : '请稍后重试')
  }
}

function openApprove(d: ProjectDelay) {
  approving.value = d
  approveNote.value = ''
}

async function approve(d: ProjectDelay, ok: boolean) {
  if (ok) await delayService.approve(d.id, '项目经理', approveNote.value || undefined)
  else await delayService.reject(d.id, '项目经理', approveNote.value || undefined)
  await load()
  if (ok) toast.ok('已批准', `项目计划完成日顺延至 ${project.value.endDate}`)
  else toast.ok('已驳回')
  approving.value = null
}

function openRevoke(d: ProjectDelay) {
  revoking.value = d
  revokeNote.value = ''
}

async function revoke() {
  const d = revoking.value
  if (!d) return
  await delayService.revoke(d.id, revokeNote.value || undefined)
  revoking.value = null
  await load()
  toast.ok('已作废', `项目计划完成日回到 ${project.value.endDate || '原计划'}`)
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
          <p class="mt-0.5 text-[12px] text-ink-3">
            当前计划完成日 <b class="t-num text-ink-1">{{ project.endDate || '未设置' }}</b> · 共 {{ summary.count }} 条 ·
            待审批 {{ summary.pending }} · 已批准顺延 {{ summary.approvedDays }} 天
          </p>
          <p v-if="project.baselineEndDate" class="mt-0.5 text-[12px] text-ink-4">
            原始基线 <b class="t-num text-ink-2">{{ project.baselineEndDate }}</b> →
            现计划 <b class="t-num text-ink-2">{{ project.endDate }}</b>
            （可比对每次延期的「原计划 → 延期至」，过往记录不会被覆盖）
          </p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate()"><Plus class="h-4 w-4" />申请延期</GlassButton>
      </div>

      <GlassEmpty v-if="loading || !list.length" text="暂无延期记录" hint="甲方改期、材料晚到、天气停工都从这里留痕" />

      <ul v-else class="space-y-2">
        <li v-for="d in list" :key="d.id" class="rounded-[16px] bg-nv-1 p-3.5">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <GlassBadge :label="label(STATUS, d.status)" size="xs" :tone="toneOf(d.status)" />
                <GlassBadge :label="label(REASON, d.reason)" size="xs" />
                <GlassBadge :label="`责任：${label(RESP, d.responsible)}`" size="xs" :dot="false" />
                <span class="text-[13px] font-medium" :class="d.status === 'revoked' ? 'text-ink-3 line-through' : 'text-ink-1'">
                  顺延 {{ d.days }} 天
                </span>
              </div>
              <p class="t-num mt-1 text-[12px] text-ink-4">
                原计划 {{ d.planEndDate }} → 延期至 {{ d.expectEndDate }}
              </p>
              <p v-if="d.description" class="mt-1.5 text-[12px] text-ink-2">{{ d.description }}</p>
              <p v-if="d.approvedAt" class="mt-1 text-[12px] text-accent">
                审批：{{ d.approver }} · {{ d.approveNote ?? '已通过' }}（{{ d.approvedAt.slice(0, 10) }}）
              </p>
              <p v-if="d.revokedAt" class="mt-1 text-[12px] text-ink-3">
                作废：{{ d.revokeNote || '已撤销' }}（{{ d.revokedAt.slice(0, 10) }}）
              </p>
            </div>
            <div class="flex items-center gap-1">
              <template v-if="d.status === 'pending'">
                <GlassButton size="sm" tone="ok" @click="openApprove(d)"><Check class="h-3.5 w-3.5" />批准</GlassButton>
                <GlassButton size="sm" tone="risk" @click="approve(d, false)"><X class="h-3.5 w-3.5" />驳回</GlassButton>
              </template>
              <GlassButton v-if="d.status === 'approved'" size="sm" variant="ghost" @click="openRevoke(d)">
                <RotateCcw class="h-3.5 w-3.5" />作废
              </GlassButton>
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
        <GlassField label="原计划完成日" hint="快照，不可修改">
          <GlassInput :model-value="form.planEndDate" type="date" disabled
            @update:model-value="form = { ...form, planEndDate: String($event ?? '') }" />
        </GlassField>
        <GlassField label="延期至（新计划完成日）" required :error="delayErr.expectEndDate">
          <GlassInput :model-value="form.expectEndDate" type="date" @update:model-value="onExpect(String($event ?? ''))" @blur="delayTouch('expectEndDate')" />
        </GlassField>
        <GlassField label="顺延天数" :span="2">
          <p class="t-num text-[15px] font-semibold" :class="draftInvalid ? 'text-risk' : 'text-ink-1'">
            {{ draftInvalid ? `日期必须晚于 ${form.planEndDate}` : `${draftDays} 天` }}
          </p>
          <p v-if="!draftInvalid" class="mt-0.5 text-[12px] text-ink-3">
            计划完成日将从 {{ form.planEndDate }} 顺延到 {{ form.expectEndDate }}
          </p>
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
        <GlassButton variant="primary" :disabled="draftInvalid" @click="save">提交申请</GlassButton>
      </template>
    </GlassModal>

    <GlassModal :open="!!approving" title="审批延期" width="520px" @close="approving = null">
      <p class="text-[13px] text-ink-2">
        申请将计划完成日由 <b class="t-num text-ink-1">{{ approving?.planEndDate }}</b> 顺延至
        <b class="t-num text-ink-1">{{ approving?.expectEndDate }}</b>（{{ approving?.days }} 天）。
      </p>
      <p class="mt-1 text-[12px] text-ink-3">批准后项目计划完成日与相关阶段日期一起顺延，只往后不往前。</p>
      <GlassField label="审批意见" class="mt-3">
        <GlassInput v-model="approveNote" type="textarea" :rows="2" placeholder="可选" />
      </GlassField>
      <template #footer>
        <GlassButton variant="ghost" @click="approving = null">取消</GlassButton>
        <GlassButton tone="risk" @click="approving && approve(approving, false)">驳回</GlassButton>
        <GlassButton tone="ok" @click="approving && approve(approving, true)">批准</GlassButton>
      </template>
    </GlassModal>

    <GlassModal :open="!!revoking" title="作废已批准的延期" width="520px" @close="revoking = null">
      <p class="text-[13px] text-ink-2">
        这条延期把计划完成日顺延到了 <b class="t-num text-ink-1">{{ revoking?.expectEndDate }}</b>。作废后项目计划完成日回到
        <b class="t-num text-ink-1">{{ revoking?.planEndDate }}</b>（若还有更晚的已批准延期，以那条为准），单据保留留痕。
      </p>
      <GlassField label="作废原因" class="mt-3">
        <GlassInput v-model="revokeNote" type="textarea" :rows="2" placeholder="例如：日期填错、甲方又改了工期" />
      </GlassField>
      <template #footer>
        <GlassButton variant="ghost" @click="revoking = null">取消</GlassButton>
        <GlassButton tone="risk" @click="revoke">确认作废</GlassButton>
      </template>
    </GlassModal>
  </div>
</template>