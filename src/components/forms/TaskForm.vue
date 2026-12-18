<script setup lang="ts">
/** 任务表单：新增 / 编辑共用 */
import { computed, ref, watch } from 'vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassSwitch from '@/components/glass/GlassSwitch.vue'
import { TASK_STATUS, PRIORITY } from '@/constants'
import { useLookups } from '@/composables/useLookups'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { taskService } from '@/services/taskService'
import type { Priority, Task, TaskStatus } from '@/models'

const props = defineProps<{ modelValue: Partial<Task> | null; projectId?: string; progressOnly?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: Partial<Task> | null] }>()

const { empOptions, projOptions, employees } = useLookups()

const form = ref<Partial<Task>>({})

watch(
  () => props.modelValue,
  (v) => {
    form.value = v
      ? { ...v }
      : {
          projectId: props.projectId ?? '',
          status: 'todo' as TaskStatus,
          progress: 0,
          priority: 'medium' as Priority,
          memberIds: [],
          startDate: new Date().toISOString().slice(0, 10),
          dueDate: new Date().toISOString().slice(0, 10),
        }
  },
  { immediate: true },
)

function patch(key: keyof Task, value: unknown) {
  form.value = { ...form.value, [key]: value }
  emit('update:modelValue', form.value)
}

const memberOptions = computed(() =>
  employees.value.map((e) => ({ value: e.id, label: `${e.name} · ${e.position}` })),
)

const projectTasks = ref<Task[]>([])
async function loadTasks() {
  if (!form.value.projectId) {
    projectTasks.value = []
    return
  }
  projectTasks.value = await taskService.byProject(form.value.projectId)
}
watch(() => form.value.projectId, loadTasks, { immediate: true })

const depOptions = computed(() =>
  projectTasks.value
    .filter((t) => t.id !== form.value.id)
    .map((t) => ({ value: t.id, label: t.name })),
)
function toggleDep(id: string) {
  const cur = (form.value.dependencies ?? []).map((d) => d.taskId)
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
  patch(
    'dependencies',
    next.map((taskId) => ({ taskId, type: 'FS' as const, lag: 0 })),
  )
}

function toggleMember(id: string) {
  const cur = form.value.memberIds ?? []
  patch('memberIds', cur.includes(id) ? cur.filter((m) => m !== id) : [...cur, id])
}

const { errors, markTouched, validate } = useFormValidation(
  (k) => (form.value as Record<string, unknown>)[k],
  { name: [required('任务名称')], projectId: [required('所属项目')] },
)
defineExpose({ validate })
</script>

<template>
  <div v-if="form && props.progressOnly" class="grid gap-3.5">
    <div class="rounded-[16px] border border-glass-line bg-nv-1 p-3.5">
      <p class="text-[13.5px] font-semibold text-ink-1">{{ form.name }}</p>
      <p class="mt-1 text-[12px] text-ink-3">{{ form.description || '更新当前任务的完成进度' }}</p>
    </div>
    <GlassField label="我的完成进度" :hint="`${form.progress ?? 0}%`">
      <input type="range" min="0" max="100" step="1" :value="form.progress ?? 0" class="h-10.5 w-full accent-[#0A84FF]" @input="patch('progress', Number(($event.target as HTMLInputElement).value))" />
    </GlassField>
  </div>
  <div v-else-if="form" class="grid gap-3.5 sm:grid-cols-2">
    <GlassField label="任务名称" required :span="2" :error="errors.name">
      <GlassInput :model-value="form.name" placeholder="例如：主楼一层摄像机安装" @update:model-value="patch('name', $event)" @blur="markTouched('name')" />
    </GlassField>

    <GlassField label="所属项目" required :error="errors.projectId">
      <GlassInput
        :model-value="form.projectId"
        :options="projOptions()"
        @update:model-value="patch('projectId', $event)"
        @blur="markTouched('projectId')"
      />
    </GlassField>

    <GlassField label="负责人">
      <GlassInput :model-value="form.ownerId" :options="empOptions()" @update:model-value="patch('ownerId', $event)" />
    </GlassField>

    <GlassField label="开始时间">
      <GlassInput type="date" :model-value="form.startDate" @update:model-value="patch('startDate', $event)" />
    </GlassField>

    <GlassField label="计划结束">
      <GlassInput type="date" :model-value="form.dueDate" @update:model-value="patch('dueDate', $event)" />
    </GlassField>

    <GlassField label="状态">
      <GlassInput :model-value="form.status" :options="TASK_STATUS.map((s) => ({ value: s.value, label: s.label }))" @update:model-value="patch('status', $event)" />
    </GlassField>

    <GlassField label="优先级">
      <GlassInput :model-value="form.priority" :options="PRIORITY.map((p) => ({ value: p.value, label: p.label }))" @update:model-value="patch('priority', $event)" />
    </GlassField>

    <GlassField label="进度" :hint="`${form.progress ?? 0}%`">
      <input
        type="range"
        min="0"
        max="100"
        step="1"
        :value="form.progress ?? 0"
        class="h-10.5 w-full accent-[#0A84FF]"
        @input="patch('progress', Number(($event.target as HTMLInputElement).value))"
      />
    </GlassField>

    <GlassField label="里程碑" hint="甘特图上显示为菱形标记，用于「材料到场 / 隐蔽验收」这类节点">
      <div class="flex items-center gap-2.5">
        <GlassSwitch :model-value="!!form.milestone" @update:model-value="patch('milestone', $event)" />
        <span class="text-[12px] text-ink-3">{{ form.milestone ? '是里程碑节点' : '普通任务' }}</span>
      </div>
    </GlassField>

    <GlassField label="参与人员" :span="2">
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="m in memberOptions"
          :key="m.value"
          type="button"
          class="rounded-full border px-3 py-1 text-[12px] transition-colors"
          :class="
            (form.memberIds ?? []).includes(m.value)
              ? 'border-accent/60 bg-accent/16 text-accent'
              : 'border-glass-line bg-nv-2 text-ink-3 hover:text-ink-2'
          "
          @click="toggleMember(m.value)"
        >
          {{ m.label }}
        </button>
      </div>
    </GlassField>

    <GlassField label="前置任务" :span="2" :hint="`${form.dependencies?.length ?? 0} 个（完成-开始）`">
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="d in depOptions"
          :key="d.value"
          type="button"
          class="max-w-[220px] truncate rounded-full border px-3 py-1 text-[12px] transition-colors"
          :class="
            (form.dependencies ?? []).some((x) => x.taskId === d.value)
              ? 'border-accent/60 bg-accent/16 text-accent'
              : 'border-glass-line bg-nv-2 text-ink-3 hover:text-ink-2'
          "
          :title="d.label"
          @click="toggleDep(d.value)"
        >
          {{ d.label }}
        </button>
      </div>
      <p v-if="!depOptions.length" class="text-[12px] text-ink-4">该项目暂无其他任务可作为前置</p>
    </GlassField>

    <GlassField label="任务说明" :span="2">
      <GlassInput
        type="textarea"
        :rows="3"
        :model-value="form.description"
        placeholder="施工要求、注意事项…"
        @update:model-value="patch('description', $event)"
      />
    </GlassField>
  </div>
</template>
