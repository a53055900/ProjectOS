<script setup lang="ts">
import { ref, watch } from 'vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import { useLookups } from '@/composables/useLookups'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { CHANGE_STATUS, CHANGE_TYPE } from '@/constants'
import type { ProjectChange } from '@/models'

const props = defineProps<{ modelValue: Partial<ProjectChange> | null; projectId?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: Partial<ProjectChange> | null] }>()
const { empOptions, projOptions } = useLookups()
const form = ref<Partial<ProjectChange>>({})

watch(
  () => props.modelValue,
  (v) => {
    form.value = v
      ? { ...v }
      : {
          projectId: props.projectId ?? '',
          type: 'quantity',
          status: 'pending',
          date: new Date().toISOString().slice(0, 10),
          amountImpact: 0,
          daysImpact: 0,
          attachmentIds: [],
        }
  },
  { immediate: true },
)

function patch(key: keyof ProjectChange, value: unknown) {
  form.value = { ...form.value, [key]: value }
  emit('update:modelValue', form.value)
}

const { errors, markTouched, validate } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)[k],
  { title: [required('变更标题')], projectId: [required('所属项目')] },
)
defineExpose({ validate })
</script>

<template>
  <div v-if="form" class="grid gap-3.5 sm:grid-cols-2">
    <GlassField label="变更标题" required :span="2" :error="errors.title">
      <GlassInput :model-value="form.title" placeholder="例如：新增 6 个点位摄像机" @update:model-value="patch('title', $event)" @blur="markTouched('title')" />
    </GlassField>
    <GlassField label="所属项目" required :error="errors.projectId">
      <GlassInput :model-value="form.projectId" :options="projOptions()" @update:model-value="patch('projectId', $event)" @blur="markTouched('projectId')" />
    </GlassField>
    <GlassField label="变更类型">
      <GlassInput :model-value="form.type" :options="CHANGE_TYPE.map((t) => ({ value: t.value, label: t.label }))" @update:model-value="patch('type', $event)" />
    </GlassField>
    <GlassField label="变更内容">
      <GlassInput :model-value="form.before" placeholder="变更前" @update:model-value="patch('before', $event)" />
    </GlassField>
    <GlassField label="变更后">
      <GlassInput :model-value="form.after" placeholder="变更后" @update:model-value="patch('after', $event)" />
    </GlassField>
    <GlassField label="金额影响（元）" hint="可为负数">
      <GlassInput type="number" :model-value="form.amountImpact" @update:model-value="patch('amountImpact', Number($event ?? 0))" />
    </GlassField>
    <GlassField label="工期影响（天）" hint="可为负数">
      <GlassInput type="number" :model-value="form.daysImpact" @update:model-value="patch('daysImpact', Number($event ?? 0))" />
    </GlassField>
    <GlassField label="申请人">
      <GlassInput :model-value="form.applicantId" :options="empOptions()" @update:model-value="patch('applicantId', $event)" />
    </GlassField>
    <GlassField label="审批人">
      <GlassInput :model-value="form.approver" placeholder="甲方 / 负责人姓名" @update:model-value="patch('approver', $event)" />
    </GlassField>
    <GlassField label="审批状态">
      <GlassInput :model-value="form.status" :options="CHANGE_STATUS.map((s) => ({ value: s.value, label: s.label }))" @update:model-value="patch('status', $event)" />
    </GlassField>
    <GlassField label="变更日期">
      <GlassInput type="date" :model-value="form.date" @update:model-value="patch('date', $event)" />
    </GlassField>
    <GlassField label="变更原因" :span="2">
      <GlassInput type="textarea" :rows="3" :model-value="form.reason" @update:model-value="patch('reason', $event)" />
    </GlassField>
  </div>
</template>
