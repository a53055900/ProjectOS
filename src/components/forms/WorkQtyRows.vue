<script setup lang="ts">
/**
 * 施工量行编辑器（P0-9）
 * 「装了 20 台摄像机」这类结构化数量在这里录一次，
 * 保存后自动累加到 BOM 已安装数量 → 四率 → 项目进度，不需要任何人再填第二遍。
 */
import { ref, watch } from 'vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { db } from '@/database'
import type { BomItem, WorkQuantity } from '@/models'
import { Plus, Trash2 } from '@lucide/vue'

const props = defineProps<{
  modelValue: Partial<WorkQuantity>[]
  projectId?: string
  employeeId?: string
  date?: string
  location?: string
  taskId?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: Partial<WorkQuantity>[]] }>()

const rows = ref<Partial<WorkQuantity>[]>([])
const boms = ref<BomItem[]>([])

watch(
  () => props.modelValue,
  (v) => (rows.value = v ?? []),
  { immediate: true, deep: false },
)
watch(
  () => props.projectId,
  async (pid) => {
    boms.value = pid ? await db.bomItems.where('projectId').equals(pid).toArray() : []
  },
  { immediate: true },
)

const bomOptions = () => boms.value.map((b) => ({ value: b.id, label: `${b.name}${b.model ? ' ' + b.model : ''}（计划 ${b.planQty}${b.unit}）` }))

function blank(): Partial<WorkQuantity> {
  return {
    projectId: props.projectId,
    employeeId: props.employeeId,
    date: props.date,
    location: props.location,
    taskId: props.taskId,
    quantity: 1,
    unit: '台',
  }
}

function add() {
  rows.value = [...rows.value, blank()]
  emit('update:modelValue', rows.value)
}

function del(i: number) {
  rows.value = rows.value.filter((_, k) => k !== i)
  emit('update:modelValue', rows.value)
}

function patch(i: number, key: keyof WorkQuantity, value: unknown) {
  const next = rows.value.map((r, k) => (k === i ? { ...r, [key]: value } : r))
  // 选了 BOM 条目就自动带出名称与单位，避免同一件事录两遍
  if (key === 'bomItemId') {
    const b = boms.value.find((x) => x.id === value)
    if (b) {
      next[i]!.target = b.name
      next[i]!.unit = b.unit
    }
  }
  rows.value = next
  emit('update:modelValue', next)
}
</script>

<template>
  <div class="space-y-2">
    <div v-for="(r, i) in rows" :key="i" class="flex flex-wrap items-end gap-2 rounded-[14px] bg-nv-1 px-2.5 py-2">
      <div class="min-w-[168px] flex-1">
        <p class="mb-1 text-[11px] text-ink-3">清单项</p>
        <GlassInput :model-value="r.bomItemId" :options="bomOptions()" placeholder="选择 BOM 条目" @update:model-value="patch(i, 'bomItemId', $event)" />
      </div>
      <div class="min-w-[120px] flex-1">
        <p class="mb-1 text-[11px] text-ink-3">施工对象</p>
        <GlassInput :model-value="r.target" placeholder="如：摄像机" @update:model-value="patch(i, 'target', $event)" />
      </div>
      <div class="w-[92px]">
        <p class="mb-1 text-[11px] text-ink-3">数量</p>
        <GlassInput type="number" :model-value="r.quantity" @update:model-value="patch(i, 'quantity', Number($event) || 0)" />
      </div>
      <div class="w-[76px]">
        <p class="mb-1 text-[11px] text-ink-3">单位</p>
        <GlassInput :model-value="r.unit" @update:model-value="patch(i, 'unit', $event)" />
      </div>
      <div class="min-w-[110px] flex-1">
        <p class="mb-1 text-[11px] text-ink-3">部位</p>
        <GlassInput :model-value="r.location" placeholder="如：一层弱电间" @update:model-value="patch(i, 'location', $event)" />
      </div>
      <GlassButton size="sm" variant="ghost" @click="del(i)"><Trash2 class="h-3.5 w-3.5" /></GlassButton>
    </div>

    <div class="flex items-center justify-between">
      <p class="text-[11.5px] text-ink-4">
        {{ rows.length ? `已录 ${rows.length} 行，保存后自动累加到设备 / 材料完成量` : '可录入本次完成的安装、布线等实物工作量' }}
      </p>
      <GlassButton size="sm" variant="secondary" @click="add"><Plus class="h-3.5 w-3.5" />加一行</GlassButton>
    </div>
  </div>
</template>
