<script setup lang="ts">
/** 项目表单：新建 / 编辑共用（P0-1）。含阶段权重编辑，用于加权自动进度。 */
import { ref, watch } from 'vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { useLookups } from '@/composables/useLookups'
import { useFormValidation, required, dateNotBefore } from '@/composables/useFormValidation'
import { PROJECT_CATEGORY, PROJECT_STATUS } from '@/constants'
import { defaultPhases } from '@/services/projectService'
import { customerService } from '@/services/customerService'
import type { Project, ProjectPhase } from '@/models'

const props = defineProps<{ modelValue: Partial<Project> | null }>()
const emit = defineEmits<{ 'update:modelValue': [value: Partial<Project> | null] }>()

const { empOptions } = useLookups()
const form = ref<Partial<Project>>({})
const customerOptions = ref<{ value: string; label: string }[]>([])

// 客户作为统一数据源（P1-13）：可点选库内客户，也可直接输入新甲方名称
customerService.listSimple().then((list) => (customerOptions.value = list))

watch(
  () => props.modelValue,
  (v) => {
    const today = new Date().toISOString().slice(0, 10)
    const end = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10)
    form.value = v
      ? { ...v }
      : {
          status: 'planning',
          category: 'monitor',
          startDate: today,
          endDate: end,
          contractAmount: 0,
          budgetCost: 0,
          hourRate: 50,
          contactIds: [],
          tags: [],
          progressMode: 'auto',
          phases: [],
        }
  },
  { immediate: true },
)

function patch(key: keyof Project, value: unknown) {
  form.value = { ...form.value, [key]: value }
  emit('update:modelValue', form.value)
}

const phases = ref<ProjectPhase[]>([])
watch(
  () => form.value.phases,
  (v) => {
    phases.value = v?.length ? [...v] : []
  },
  { immediate: true },
)

function resetPhases() {
  if (!form.value.startDate || !form.value.endDate) return
  phases.value = defaultPhases(form.value.startDate, form.value.endDate)
  patch('phases', phases.value)
}

function addPhase() {
  const id = `ph_${Math.random().toString(36).slice(2, 9)}`
  phases.value = [
    ...phases.value,
    {
      id,
      name: '新阶段',
      start: form.value.startDate ?? '',
      end: form.value.endDate ?? '',
      progress: 0,
      status: 'todo',
      weight: 10,
    },
  ]
  patch('phases', phases.value)
}

function patchPhase(i: number, key: keyof ProjectPhase, value: unknown) {
  const next = phases.value.map((p, idx) => (idx === i ? { ...p, [key]: value } : p))
  phases.value = next
  patch('phases', next)
}

function removePhase(i: number) {
  phases.value = phases.value.filter((_, idx) => idx !== i)
  patch('phases', phases.value)
}

const weightSum = () => phases.value.reduce((a, p) => a + (p.weight ?? 0), 0)

const { errors, markTouched, validate } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)[k],
  {
    name: [required('项目名称')],
    ownerId: [required('项目负责人')],
    startDate: [required('计划开始')],
    endDate: [required('计划结束'), dateNotBefore(() => form.value.startDate, '结束日期')],
  },
)
defineExpose({ validate })

</script>

<template>
  <div v-if="form" class="space-y-4">
    <div class="grid gap-3.5 sm:grid-cols-2">
      <GlassField label="项目名称" required :span="2" :error="errors.name">
        <GlassInput :model-value="form.name" placeholder="例如：XX小区视频监控系统" @update:model-value="patch('name', $event)" @blur="markTouched('name')" />
      </GlassField>
      <GlassField label="项目编号">
        <GlassInput :model-value="form.code" placeholder="留空自动生成" @update:model-value="patch('code', $event)" />
      </GlassField>
      <GlassField label="项目类型">
        <GlassInput :model-value="form.category" :options="PROJECT_CATEGORY" @update:model-value="patch('category', $event)" />
      </GlassField>
      <GlassField label="建设单位 / 客户" :span="2">
        <div class="space-y-2">
          <GlassInput :model-value="form.customer" placeholder="甲方单位名称（可输入新客户，或从库中选择）" @update:model-value="patch('customer', $event)" />
          <div v-if="customerOptions.length" class="flex flex-wrap items-center gap-1.5">
            <span class="text-[11.5px] text-ink-4">从客户库：</span>
            <button
              v-for="c in customerOptions"
              :key="c.value"
              type="button"
              class="rounded-full border px-2.5 py-1 text-[12px] transition-colors"
              :class="form.customerId === c.value ? 'border-accent/60 bg-accent/16 text-accent' : 'border-glass-line bg-nv-2 text-ink-3 hover:text-ink-2'"
              @click="patch('customerId', c.value); patch('customer', c.label)"
            >
              {{ c.label }}
            </button>
          </div>
        </div>
      </GlassField>
      <GlassField label="施工单位">
        <GlassInput :model-value="form.contractor" placeholder="我方公司" @update:model-value="patch('contractor', $event)" />
      </GlassField>
      <GlassField label="项目负责人" required :error="errors.ownerId">
        <GlassInput :model-value="form.ownerId" :options="empOptions()" @update:model-value="patch('ownerId', $event)" @blur="markTouched('ownerId')" />
      </GlassField>
      <GlassField label="项目状态">
        <GlassInput :model-value="form.status" :options="PROJECT_STATUS" @update:model-value="patch('status', $event)" />
      </GlassField>
      <GlassField label="计划开始" required :error="errors.startDate">
        <GlassInput :model-value="form.startDate" type="date" @update:model-value="patch('startDate', $event)" @blur="markTouched('startDate')" />
      </GlassField>
      <GlassField label="计划结束" required :error="errors.endDate">
        <GlassInput :model-value="form.endDate" type="date" @update:model-value="patch('endDate', $event)" @blur="markTouched('endDate')" />
      </GlassField>
      <GlassField label="合同金额（元）" hint="变更审批通过后自动累加">
        <GlassInput :model-value="form.contractAmount" type="number" @update:model-value="patch('contractAmount', Number($event ?? 0))" />
      </GlassField>
      <GlassField label="预算成本（元）" hint="成本超支预警的基准">
        <GlassInput :model-value="form.budgetCost" type="number" @update:model-value="patch('budgetCost', Number($event ?? 0))" />
      </GlassField>
      <GlassField label="人工单价基准（元/小时）" hint="员工未设单价时的回落值">
        <GlassInput :model-value="form.hourRate" type="number" @update:model-value="patch('hourRate', Number($event ?? 0))" />
      </GlassField>
      <GlassField label="项目地址" :span="2">
        <GlassInput :model-value="form.address" placeholder="施工地点" @update:model-value="patch('address', $event)" />
      </GlassField>
      <GlassField label="项目说明" :span="2">
        <GlassInput :model-value="form.description" type="textarea" :rows="2" @update:model-value="patch('description', $event)" />
      </GlassField>
    </div>

    <div class="hairline-t pt-4">
      <div class="mb-2.5 flex items-center justify-between">
        <div>
          <p class="text-[13px] font-medium text-ink-1">阶段与权重</p>
          <p class="mt-0.5 text-[11.5px] text-ink-3">
            项目总进度 = Σ(阶段权重 × 阶段完成率) ÷ Σ权重，当前权重合计 {{ weightSum() }}
          </p>
        </div>
        <div class="flex gap-2">
          <GlassButton size="sm" variant="ghost" @click="resetPhases">按周期重置</GlassButton>
          <GlassButton size="sm" variant="secondary" @click="addPhase">添加阶段</GlassButton>
        </div>
      </div>

      <div v-if="!phases.length" class="rounded-[16px] bg-nv-1 p-4 text-center text-[12.5px] text-ink-4">
        暂无阶段，保存时不会自动计算进度
      </div>

      <div v-else class="space-y-2">
        <div
          v-for="(ph, i) in phases"
          :key="ph.id"
          class="grid grid-cols-12 items-center gap-2 rounded-[16px] bg-nv-1 p-2.5"
        >
          <div class="col-span-12 sm:col-span-3">
            <GlassInput :model-value="ph.name" size="sm" placeholder="阶段名称" @update:model-value="patchPhase(i, 'name', $event)" />
          </div>
          <div class="col-span-6 sm:col-span-2">
            <GlassInput :model-value="ph.start" size="sm" type="date" @update:model-value="patchPhase(i, 'start', $event)" />
          </div>
          <div class="col-span-6 sm:col-span-2">
            <GlassInput :model-value="ph.end" size="sm" type="date" @update:model-value="patchPhase(i, 'end', $event)" />
          </div>
          <div class="col-span-6 sm:col-span-2">
            <GlassInput :model-value="ph.status" size="sm"
              :options="[{ value: 'todo', label: '未开始' }, { value: 'doing', label: '进行中' }, { value: 'done', label: '已完成' }]"
              @update:model-value="patchPhase(i, 'status', $event)" />
          </div>
          <div class="col-span-4 sm:col-span-2">
            <GlassInput :model-value="ph.weight ?? 10" size="sm" type="number" suffix="%" @update:model-value="patchPhase(i, 'weight', Number($event ?? 0))" />
          </div>
          <div class="col-span-2 sm:col-span-1 text-right">
            <button
              type="button"
              class="focus-ring grid h-7 w-7 place-items-center rounded-full text-ink-3 transition-colors hover:bg-risk/12 hover:text-risk"
              @click="removePhase(i)"
            >
              <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
