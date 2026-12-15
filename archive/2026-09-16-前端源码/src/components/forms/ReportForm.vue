<script setup lang="ts">
/** 日报表单：新增 / 编辑共用，自动计算工作时长 */
import { computed, ref, watch } from 'vue'
import dayjs from 'dayjs'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import { useLookups } from '@/composables/useLookups'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { db } from '@/database'
import WorkQtyRows from './WorkQtyRows.vue'
import type { DailyReport, Task, WorkQuantity } from '@/models'

const props = defineProps<{ modelValue: Partial<DailyReport> | null; projectId?: string; tasks?: Task[] }>()
const emit = defineEmits<{ 'update:modelValue': [value: Partial<DailyReport> | null] }>()

/** 施工量行（P0-9）：由父组件负责与日报一起保存 */
const workQty = defineModel<Partial<WorkQuantity>[]>('workQty', { default: () => [] })

const { empOptions, projOptions } = useLookups()
const form = ref<Partial<DailyReport>>({})
const allTasks = ref<Task[]>([])

watch(
  () => props.modelValue,
  (v) => {
    form.value = v
      ? { ...v }
      : {
          projectId: props.projectId ?? '',
          date: new Date().toISOString().slice(0, 10),
          startTime: '08:00',
          endTime: '18:00',
          hours: 10,
          taskIds: [],
          photoIds: [],
        }
  },
  { immediate: true },
)

watch(
  () => props.projectId,
  async (pid) => {
    allTasks.value = pid ? await db.tasks.where('projectId').equals(pid).toArray() : []
  },
  { immediate: true },
)

const hours = computed(() => {
  const s = form.value.startTime
  const e = form.value.endTime
  if (!s || !e) return form.value.hours ?? 0
  const diff = dayjs(`2020-01-01 ${e}`).diff(dayjs(`2020-01-01 ${s}`), 'minute') / 60
  return Math.max(0, Math.round(diff * 10) / 10)
})

function patch(key: keyof DailyReport, value: unknown) {
  const next = { ...form.value, [key]: value }
  if (key === 'startTime' || key === 'endTime') {
    const s = key === 'startTime' ? String(value) : form.value.startTime
    const e = key === 'endTime' ? String(value) : form.value.endTime
    if (s && e) {
      const diff = dayjs(`2020-01-01 ${e}`).diff(dayjs(`2020-01-01 ${s}`), 'minute') / 60
      next.hours = Math.max(0, Math.round(diff * 10) / 10)
    }
  }
  form.value = next
  emit('update:modelValue', next)
}

function toggleTask(id: string) {
  const cur = form.value.taskIds ?? []
  patch('taskIds', cur.includes(id) ? cur.filter((t) => t !== id) : [...cur, id])
}

const taskOptions = computed(() => (props.tasks ?? allTasks.value).map((t) => ({ value: t.id, label: t.name })))

const { errors, markTouched, validate } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)[k],
  {
    date: [required('日期')],
    projectId: [required('项目')],
    content: [required('工作内容')],
  },
)
defineExpose({ validate })
</script>

<template>
  <div v-if="form" class="grid gap-3.5 sm:grid-cols-2">
    <GlassField label="日期" required :error="errors.date">
      <GlassInput type="date" :model-value="form.date" @update:model-value="patch('date', $event)" @blur="markTouched('date')" />
    </GlassField>
    <GlassField label="项目" required :error="errors.projectId">
      <GlassInput :model-value="form.projectId" :options="projOptions()" @update:model-value="patch('projectId', $event)" @blur="markTouched('projectId')" />
    </GlassField>
    <GlassField label="填报人">
      <GlassInput :model-value="form.employeeId" :options="empOptions()" @update:model-value="patch('employeeId', $event)" />
    </GlassField>
    <GlassField label="工作地点">
      <GlassInput :model-value="form.location" placeholder="例如：主楼一层弱电间" @update:model-value="patch('location', $event)" />
    </GlassField>

    <GlassField label="开始时间">
      <GlassInput type="time" :model-value="form.startTime" @update:model-value="patch('startTime', $event)" />
    </GlassField>
    <GlassField label="结束时间" :hint="`自动计算 ${hours} 小时`">
      <GlassInput type="time" :model-value="form.endTime" @update:model-value="patch('endTime', $event)" />
    </GlassField>

    <GlassField label="工作内容" required :span="2" :error="errors.content">
      <GlassInput
        type="textarea"
        :rows="4"
        :model-value="form.content"
        placeholder="今日完成的施工内容…"
        @update:model-value="patch('content', $event)"
        @blur="markTouched('content')"
      />
    </GlassField>

    <GlassField label="完成任务" :span="2">
      <div class="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
        <button
          v-for="t in taskOptions"
          :key="t.value"
          type="button"
          class="rounded-full border px-3 py-1 text-[12px] transition-colors"
          :class="
            (form.taskIds ?? []).includes(t.value)
              ? 'border-accent/60 bg-accent/16 text-accent'
              : 'border-glass-line bg-nv-2 text-ink-3 hover:text-ink-2'
          "
          @click="toggleTask(t.value)"
        >
          {{ t.label }}
        </button>
        <p v-if="!taskOptions.length" class="text-[12px] text-ink-4">该项目暂无任务</p>
      </div>
    </GlassField>

    <GlassField
      label="施工量"
      :span="2"
      hint="录一次即可：自动累加到设备 / 材料完成量、四率与项目进度"
    >
      <WorkQtyRows
        v-model="workQty"
        :project-id="form.projectId"
        :employee-id="form.employeeId"
        :date="form.date"
        :location="form.location"
        :task-id="form.taskIds?.[0]"
      />
    </GlassField>

    <GlassField label="存在问题">
      <GlassInput
        type="textarea"
        :rows="2"
        :model-value="form.problems"
        placeholder="现场遇到的障碍…"
        @update:model-value="patch('problems', $event)"
      />
    </GlassField>
    <GlassField label="明日计划">
      <GlassInput
        type="textarea"
        :rows="2"
        :model-value="form.planTomorrow"
        placeholder="明日工作安排…"
        @update:model-value="patch('planTomorrow', $event)"
      />
    </GlassField>
  </div>
</template>
