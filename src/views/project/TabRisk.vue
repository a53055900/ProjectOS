<script setup lang="ts">
/** 项目风险台账（P1-5）：可由预警一键转入 */
import { onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { riskService } from '@/services/workRecordService'
import { collectAlerts } from '@/metrics/alerts'
import { useToast } from '@/composables/useToast'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { RISK_LEVEL, RISK_STATUS, labelOf } from '@/constants'
import type { Project, Risk } from '@/models'
import { Plus, ShieldAlert, Trash2 } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const toast = useToast()

const list = ref<Risk[]>([])
const alerts = ref<Awaited<ReturnType<typeof collectAlerts>>>([])
const loading = ref(true)
const open = ref(false)
const form = ref<Partial<Risk>>({})

const { errors: riskErr, markTouched: riskTouch, validate: validateRisk } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)?.[k],
  { title: [required('风险标题')] },
)

async function load() {
  loading.value = true
  const [l, a] = await Promise.all([riskService.byProject(props.projectId), collectAlerts()])
  list.value = l
  alerts.value = a.filter((x) => x.projectId === props.projectId)
  loading.value = false
}
onMounted(load)

function openCreate(alert?: (typeof alerts.value)[number]) {
  form.value = {
    projectId: props.projectId,
    category: alert ? (alert.kind === 'cost' ? 'cost' : alert.kind === 'schedule' ? 'schedule' : 'other') : 'other',
    level: alert ? (alert.level === 'severe' ? 'severe' : alert.level === 'risk' ? 'high' : 'medium') : 'medium',
    status: 'open',
    foundAt: new Date().toISOString().slice(0, 10),
    title: alert?.title ?? '',
    description: alert?.desc ?? '',
  }
  open.value = true
}

async function save() {
  const v = form.value
  validateRisk()
  if (!v.title?.trim()) return toast.warn('请填写风险标题')
  const payload = { ...v } as Omit<Risk, 'id' | 'createdAt' | 'updatedAt'>
  if (v.id) await riskService.update(v.id, payload)
  else await riskService.create(payload)
  toast.ok('已保存')
  open.value = false
  await load()
}

async function close(r: Risk) {
  await riskService.close(r.id)
  toast.ok('风险已关闭')
  await load()
}

async function remove(r: Risk) {
  await riskService.remove(r.id)
  await load()
}
</script>

<template>
  <div class="space-y-3">
    <GlassCard v-if="alerts.length" padding="lg">
      <div class="mb-2.5 flex items-center gap-1.5">
        <ShieldAlert class="h-4 w-4 text-risk" />
        <span class="text-[13px] font-medium text-ink-1">系统检测到 {{ alerts.length }} 条预警</span>
      </div>
      <ul class="space-y-1.5">
        <li v-for="a in alerts" :key="a.id" class="flex flex-wrap items-center gap-2 rounded-[14px] bg-nv-1 px-3 py-2">
          <GlassBadge :label="a.kind === 'cost' ? '成本' : a.kind === 'schedule' ? '工期' : a.kind === 'purchase' ? '采购' : a.kind === 'issue' ? '问题' : '进度'" size="xs"
            :tone="a.level === 'severe' ? 'risk' : 'warn'" />
          <span class="min-w-0 flex-1 truncate text-[12.5px] text-ink-1">{{ a.title }}</span>
          <GlassButton size="sm" variant="ghost" @click="openCreate(a)">转风险</GlassButton>
        </li>
      </ul>
    </GlassCard>

    <GlassCard padding="lg">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">风险台账</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">
            共 {{ list.length }} 条 · 未关闭 {{ list.filter((r) => r.status !== 'closed').length }} · 高风险
            {{ list.filter((r) => r.level === 'high' || r.level === 'severe').length }}
          </p>
        </div>
        <GlassButton variant="primary" size="sm" @click="openCreate()"><Plus class="h-4 w-4" />新增风险</GlassButton>
      </div>

      <GlassEmpty v-if="loading || !list.length" text="暂无风险记录" />

      <ul v-else class="space-y-2">
        <li v-for="r in list" :key="r.id" class="rounded-[16px] bg-nv-1 p-3.5">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <GlassBadge :label="labelOf(RISK_LEVEL, r.level)" size="xs" :tone="r.level === 'high' || r.level === 'severe' ? 'risk' : 'warn'" />
                <GlassBadge :label="labelOf(RISK_STATUS, r.status)" size="xs" :dot="false" />
                <span class="text-[13.5px] font-medium text-ink-1">{{ r.title }}</span>
              </div>
              <p class="t-num mt-1 text-[11.5px] text-ink-4">发现 {{ r.foundAt }}<template v-if="r.dueDate"> · 应对期限 {{ r.dueDate }}</template></p>
              <p v-if="r.description" class="mt-1.5 text-[12.5px] text-ink-2">{{ r.description }}</p>
              <p v-if="r.measure" class="mt-1 text-[12px] text-accent">措施：{{ r.measure }}</p>
            </div>
            <div class="flex items-center gap-1">
              <GlassButton v-if="r.status !== 'closed'" size="sm" variant="ghost" @click="close(r)">关闭</GlassButton>
              <button class="rounded-full p-1.5 text-ink-3 hover:bg-risk/10 hover:text-risk" @click="remove(r)">
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </li>
      </ul>
    </GlassCard>

    <GlassModal :open="open" title="风险登记" width="620px" @close="open = false">
      <div class="grid gap-3 sm:grid-cols-2">
        <GlassField label="风险标题" required :span="2" :error="riskErr.title">
          <GlassInput :model-value="form.title" @update:model-value="form = { ...form, title: String($event ?? '') }" @blur="riskTouch('title')" />
        </GlassField>
        <GlassField label="分类">
          <GlassInput :model-value="form.category"
            :options="[{ value: 'schedule', label: '工期' }, { value: 'cost', label: '成本' }, { value: 'quality', label: '质量' }, { value: 'safety', label: '安全' }, { value: 'contract', label: '合同' }, { value: 'other', label: '其他' }]"
            @update:model-value="form = { ...form, category: $event as Risk['category'] }" />
        </GlassField>
        <GlassField label="等级">
          <GlassInput :model-value="form.level" :options="RISK_LEVEL" @update:model-value="form = { ...form, level: $event as Risk['level'] }" />
        </GlassField>
        <GlassField label="应对期限">
          <GlassInput :model-value="form.dueDate" type="date" @update:model-value="form = { ...form, dueDate: String($event ?? '') }" />
        </GlassField>
        <GlassField label="责任人（员工ID）">
          <GlassInput :model-value="form.ownerId" @update:model-value="form = { ...form, ownerId: String($event ?? '') }" />
        </GlassField>
        <GlassField label="描述" :span="2">
          <GlassInput :model-value="form.description" type="textarea" :rows="2" @update:model-value="form = { ...form, description: String($event ?? '') }" />
        </GlassField>
        <GlassField label="应对措施" :span="2">
          <GlassInput :model-value="form.measure" type="textarea" :rows="2" @update:model-value="form = { ...form, measure: String($event ?? '') }" />
        </GlassField>
      </div>
      <template #footer>
        <GlassButton variant="ghost" @click="open = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassModal>
  </div>
</template>
