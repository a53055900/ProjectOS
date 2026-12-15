<script setup lang="ts">
/** 问题表单：发现 → 分配 → 处理 → 验证 → 关闭 */
import { ref, watch } from 'vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import { useLookups } from '@/composables/useLookups'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { ISSUE_STATUS, PRIORITY } from '@/constants'
import type { Issue } from '@/models'

const props = defineProps<{ modelValue: Partial<Issue> | null; projectId?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: Partial<Issue> | null] }>()

const { empOptions, projOptions } = useLookups()
const form = ref<Partial<Issue>>({})

watch(
  () => props.modelValue,
  (v) => {
    form.value = v
      ? { ...v }
      : {
          projectId: props.projectId ?? '',
          status: 'open',
          priority: 'medium',
          foundAt: new Date().toISOString().slice(0, 10),
          photoIds: [],
          attachmentIds: [],
        }
  },
  { immediate: true },
)

function patch(key: keyof Issue, value: unknown) {
  form.value = { ...form.value, [key]: value }
  emit('update:modelValue', form.value)
}

const { errors, markTouched, validate } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)[k],
  { title: [required('问题名称')], projectId: [required('所属项目')] },
)
defineExpose({ validate })
</script>

<template>
  <div v-if="form" class="grid gap-3.5 sm:grid-cols-2">
    <GlassField label="问题名称" required :span="2" :error="errors.title">
      <GlassInput :model-value="form.title" placeholder="简明描述问题现象" @update:model-value="patch('title', $event)" @blur="markTouched('title')" />
    </GlassField>
    <GlassField label="所属项目" required :error="errors.projectId">
      <GlassInput :model-value="form.projectId" :options="projOptions()" @update:model-value="patch('projectId', $event)" @blur="markTouched('projectId')" />
    </GlassField>
    <GlassField label="发现时间">
      <GlassInput type="date" :model-value="form.foundAt" @update:model-value="patch('foundAt', $event)" />
    </GlassField>
    <GlassField label="发现人">
      <GlassInput :model-value="form.finderId" :options="empOptions()" @update:model-value="patch('finderId', $event)" />
    </GlassField>
    <GlassField label="责任人">
      <GlassInput :model-value="form.ownerId" :options="empOptions()" @update:model-value="patch('ownerId', $event)" />
    </GlassField>
    <GlassField label="优先级">
      <GlassInput :model-value="form.priority" :options="PRIORITY.map((p) => ({ value: p.value, label: p.label }))" @update:model-value="patch('priority', $event)" />
    </GlassField>
    <GlassField label="状态">
      <GlassInput :model-value="form.status" :options="ISSUE_STATUS.map((s) => ({ value: s.value, label: s.label }))" @update:model-value="patch('status', $event)" />
    </GlassField>
    <GlassField label="整改期限" hint="逾期未关闭进入预警">
      <GlassInput type="date" :model-value="form.dueDate" @update:model-value="patch('dueDate', $event)" />
    </GlassField>
    <GlassField label="复核人">
      <GlassInput :model-value="form.verifierId" :options="empOptions()" @update:model-value="patch('verifierId', $event)" />
    </GlassField>
    <GlassField label="整改花费" hint="计入项目成本">
      <GlassInput type="number" :model-value="form.rectifyCost" placeholder="0" @update:model-value="patch('rectifyCost', Number($event) || 0)" />
    </GlassField>
    <GlassField label="关闭时间" hint="状态置为已关闭时填写">
      <GlassInput type="date" :model-value="form.closedAt" @update:model-value="patch('closedAt', $event)" />
    </GlassField>
    <GlassField label="问题描述" :span="2">
      <GlassInput type="textarea" :rows="3" :model-value="form.description" placeholder="详细记录问题现象与影响范围" @update:model-value="patch('description', $event)" />
    </GlassField>
    <GlassField label="处理方案" :span="2">
      <GlassInput type="textarea" :rows="3" :model-value="form.solution" placeholder="解决措施与验证方式" @update:model-value="patch('solution', $event)" />
    </GlassField>
  </div>
</template>
