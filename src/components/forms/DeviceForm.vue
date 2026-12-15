<script setup lang="ts">
/** 设备表单：新增 / 编辑共用 */
import { ref, watch } from 'vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import { useLookups } from '@/composables/useLookups'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { DEVICE_STATUS } from '@/constants'
import type { Device } from '@/models'

const props = defineProps<{ modelValue: Partial<Device> | null; projectId?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: Partial<Device> | null] }>()

const { empOptions, projOptions } = useLookups()
const form = ref<Partial<Device>>({})

watch(
  () => props.modelValue,
  (v) => {
    form.value = v
      ? { ...v }
      : {
          projectId: props.projectId ?? '',
          status: 'stock',
          installDate: new Date().toISOString().slice(0, 10),
          category: '前端设备',
        }
  },
  { immediate: true },
)

function patch(key: keyof Device, value: unknown) {
  form.value = { ...form.value, [key]: value }
  emit('update:modelValue', form.value)
}

const { errors, markTouched, validate } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)[k],
  { name: [required('设备名称')] },
)
defineExpose({ validate })
</script>

<template>
  <div v-if="form" class="grid gap-3.5 sm:grid-cols-2">
    <GlassField label="设备名称" required :error="errors.name">
      <GlassInput :model-value="form.name" placeholder="例如：网络球型摄像机" @update:model-value="patch('name', $event)" @blur="markTouched('name')" />
    </GlassField>
    <GlassField label="设备编号">
      <GlassInput :model-value="form.code" placeholder="DEV-0101" @update:model-value="patch('code', $event)" />
    </GlassField>
    <GlassField label="品牌">
      <GlassInput :model-value="form.brand" @update:model-value="patch('brand', $event)" />
    </GlassField>
    <GlassField label="型号">
      <GlassInput :model-value="form.model" @update:model-value="patch('model', $event)" />
    </GlassField>
    <GlassField label="序列号">
      <GlassInput :model-value="form.serial" @update:model-value="patch('serial', $event)" />
    </GlassField>
    <GlassField label="MAC 地址">
      <GlassInput :model-value="form.mac" placeholder="00:1A:2B:3C:4D:5E" @update:model-value="patch('mac', $event)" />
    </GlassField>
    <GlassField label="IP 地址">
      <GlassInput :model-value="form.ip" placeholder="192.168.10.101" @update:model-value="patch('ip', $event)" />
    </GlassField>
    <GlassField label="所属项目">
      <GlassInput :model-value="form.projectId" :options="[{ value: '', label: '未分配（在库）' }, ...projOptions()]" @update:model-value="patch('projectId', $event)" />
    </GlassField>
    <GlassField label="安装位置">
      <GlassInput :model-value="form.location" placeholder="例如：主楼一层大厅" @update:model-value="patch('location', $event)" />
    </GlassField>
    <GlassField label="状态">
      <GlassInput :model-value="form.status" :options="DEVICE_STATUS.map((s) => ({ value: s.value, label: s.label }))" @update:model-value="patch('status', $event)" />
    </GlassField>
    <GlassField label="安装日期">
      <GlassInput type="date" :model-value="form.installDate" @update:model-value="patch('installDate', $event)" />
    </GlassField>
    <GlassField label="安装人员">
      <GlassInput :model-value="form.installerId" :options="empOptions()" @update:model-value="patch('installerId', $event)" />
    </GlassField>
    <GlassField label="保修截止">
      <GlassInput type="date" :model-value="form.warrantyUntil" @update:model-value="patch('warrantyUntil', $event)" />
    </GlassField>
    <GlassField label="单价（元）">
      <GlassInput type="number" :model-value="form.price" @update:model-value="patch('price', Number($event ?? 0))" />
    </GlassField>
    <GlassField label="备注" :span="2">
      <GlassInput type="textarea" :rows="2" :model-value="form.remark" @update:model-value="patch('remark', $event)" />
    </GlassField>
  </div>
</template>
