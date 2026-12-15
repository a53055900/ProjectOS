<script setup lang="ts">
/** 日报表单：新增 / 编辑共用，自动计算工作时长 */
import { computed, ref, watch } from 'vue'
import dayjs from 'dayjs'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { employeeService } from '@/services/employeeService'
import type { Employee } from '@/models'
import { Plus } from '@lucide/vue'
import { friendlyRemoteError } from '@/utils/remoteError'
import { useFormValidation, required } from '@/composables/useFormValidation'
import { reportContentError } from '@/utils/reportRules'
import { db } from '@/database'
import { getStoredServerSession } from '@/data/serverSession'
import WorkQtyRows from './WorkQtyRows.vue'
import type { DailyReport, Task, WorkQuantity } from '@/models'

const props = defineProps<{ modelValue: Partial<DailyReport> | null; projectId?: string; tasks?: Task[]; workerMode?: boolean; employeeId?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: Partial<DailyReport> | null] }>()

/** 施工量行（P0-9）：由父组件负责与日报一起保存 */
const workQty = defineModel<Partial<WorkQuantity>[]>('workQty', { default: () => [] })

const { empOptions, projOptions, refreshEmployees } = useLookups()
const toast = useToast()
const form = ref<Partial<DailyReport>>({})
const allTasks = ref<Task[]>([])
const employeeSheetOpen = ref(false)
const employeeSaving = ref(false)
const newEmployee = ref({ name: '', code: '', department: '', position: '', phone: '' })

function openEmployeeCreate() {
  if (props.workerMode) return
  newEmployee.value = { name: '', code: '', department: '', position: '', phone: '' }
  employeeSheetOpen.value = true
}

async function saveEmployee() {
  const name = newEmployee.value.name.trim()
  if (!name) {
    toast.warn('请填写员工姓名')
    return
  }
  const phone = newEmployee.value.phone.trim()
  if (phone && !/^1[3-9]\d{9}$/.test(phone.replace(/[-\s]/g, ''))) {
    toast.warn('手机号格式不正确', '请输入 11 位大陆手机号')
    return
  }
  employeeSaving.value = true
  try {
    const created = await employeeService.create({
      ...newEmployee.value,
      name,
      code: newEmployee.value.code.trim(),
      phone,
      skill: '',
      hireDate: dayjs().format('YYYY-MM-DD'),
      status: 'active',
      hourRate: 60,
      projectIds: form.value.projectId ? [form.value.projectId] : [],
      avatarHue: Math.floor(Math.random() * 360),
      remark: '',
    } as Omit<Employee, 'id' | 'createdAt' | 'updatedAt'>)
    await refreshEmployees()
    patch('employeeId', created.id)
    employeeSheetOpen.value = false
    toast.ok('已新增员工', created.name)
  } catch (error) {
    toast.error('新增员工失败', friendlyRemoteError(error))
  } finally {
    employeeSaving.value = false
  }
}

watch(
  () => props.modelValue,
  (v) => {
    /* 没有 id 就是「新建」：日期/时间给默认值，父组件传进来的项目、填报人再覆盖上去，
       否则一线打开就是空日期、点保存被「日期不能为空」拦住 */
    const isNew = !v || !v.id
    form.value = isNew
      ? {
          date: dayjs().format('YYYY-MM-DD'),
          startTime: '08:00',
          endTime: '18:00',
          hours: 10,
          taskIds: [],
          photoIds: [],
          projectId: props.projectId ?? '',
          ...(props.workerMode
            ? { employeeId: props.employeeId || getStoredServerSession()?.employeeId || '' }
            : {}),
          ...(v ?? {}),
        }
      : { ...v, ...(props.workerMode && props.employeeId ? { employeeId: props.employeeId } : {}) }
  },
  { immediate: true },
)

watch(
  () => form.value.projectId,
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
  if (key === 'projectId') next.taskIds = []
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
    employeeId: [required('填报人')],
    content: [(v: unknown) => reportContentError(v)],
    hours: [
      (v: unknown) => {
        const n = Number(v)
        if (v === undefined || v === null || v === '' || Number.isNaN(n)) return '请填写工时'
        if (n <= 0.5) return '工时需大于 0.5 小时'
        if (n > 24) return '工时不能超过 24 小时'
        return undefined
      },
    ],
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
      <GlassInput :model-value="form.projectId" :options="projOptions()" :disabled="props.workerMode && Boolean(form.id)" @update:model-value="patch('projectId', $event)" @blur="markTouched('projectId')" />
    </GlassField>
    <GlassField label="填报人" required :error="errors.employeeId">
      <div class="flex items-center gap-2">
        <GlassInput class="min-w-0 flex-1" :model-value="form.employeeId" :options="empOptions()" :disabled="props.workerMode" @update:model-value="patch('employeeId', $event)" />
        <button v-if="!props.workerMode" type="button" class="focus-ring grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-glass-line bg-nv-2 text-ink-2 transition-colors hover:border-accent/50 hover:text-accent" title="新增员工" aria-label="新增员工" @click="openEmployeeCreate">
          <Plus class="h-4 w-4" />
        </button>
      </div>
    </GlassField>
    <GlassField label="工作内容" required :span="2" :error="errors.content">
      <GlassInput
        type="textarea"
        :rows="4"
        :model-value="form.content"
        placeholder="至少 8 个字，例如：二楼完成网线敷设 50 米"
        @update:model-value="patch('content', $event)"
        @blur="markTouched('content')"
      />
    </GlassField>

    <GlassField label="工作地点">
      <GlassInput :model-value="form.location" placeholder="例如：主楼一层弱电间" @update:model-value="patch('location', $event)" />
    </GlassField>

    <GlassField label="开始时间">
      <GlassInput type="time" :model-value="form.startTime" @update:model-value="patch('startTime', $event)" />
    </GlassField>
    <GlassField label="结束时间" :error="errors.hours" :hint="`自动计算 ${hours} 小时`">
      <GlassInput type="time" :model-value="form.endTime" @update:model-value="patch('endTime', $event)" />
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
  <GlassSheet :open="employeeSheetOpen" title="新增员工" subtitle="创建后自动填入当前日报" size="auto" @close="employeeSheetOpen = false">
    <div class="grid gap-3.5 sm:grid-cols-2">
      <GlassField label="姓名" required><GlassInput v-model="newEmployee.name" placeholder="姓名" /></GlassField>
      <GlassField label="工号"><GlassInput v-model="newEmployee.code" placeholder="可选" /></GlassField>
      <GlassField label="部门"><GlassInput v-model="newEmployee.department" placeholder="可选" /></GlassField>
      <GlassField label="职位"><GlassInput v-model="newEmployee.position" placeholder="可选" /></GlassField>
      <GlassField label="电话" :span="2"><GlassInput v-model="newEmployee.phone" type="tel" placeholder="可选" /></GlassField>
    </div>
    <template #footer>
      <GlassButton variant="ghost" @click="employeeSheetOpen = false">取消</GlassButton>
      <GlassButton variant="primary" :loading="employeeSaving" :disabled="employeeSaving" @click="saveEmployee">保存员工</GlassButton>
    </template>
  </GlassSheet>
</template>
