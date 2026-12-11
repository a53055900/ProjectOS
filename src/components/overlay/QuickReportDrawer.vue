<script setup lang="ts">
/**
 * 快速日报（覆盖层 → Vue 组件）
 * 从任务 / 项目详情进来也能填：项目、填报人、工时自动带出，只想让人写"今天干了什么"。
 * 断网时进本地兜底队列，联网后自动补交。
 */
import { computed, onMounted, ref, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { useToast } from '@/composables/useToast'
import { useLookups } from '@/composables/useLookups'
import { reportService } from '@/services/reportService'
import { taskService } from '@/services/taskService'
import { getStoredServerSession } from '@/data/serverSession'
import { connectionState } from '@/data/connection'
import { enqueueReport, flushQueue } from '@/data/fieldQueue'
import { todayISO } from '@/utils'
import { reportContentError } from '@/utils/reportRules'
import type { Task } from '@/models'

const props = defineProps<{ open: boolean; projectId?: string; taskId?: string }>()
const emit = defineEmits<{ close: []; saved: [] }>()

const { ok, err } = useToast()
const { projOptions, empOptions, projects, employees } = useLookups()

/** 表单里的项目 id；与 props.projectId（预设值）区分命名，避免同名冲突 */
const formProjectId = ref('')
const employeeId = ref('')
const date = ref(todayISO())
const hours = ref<string | number>(8)
const content = ref('')
const location = ref('')
const problems = ref('')
const plan = ref('')
const busy = ref(false)
const moreOpen = ref(false)
const tasks = ref<Task[]>([])
const picked = ref<string[]>([])

const projectOptions = computed(() => projOptions())
const employeeOptions = computed(() => empOptions())
const online = computed(() => connectionState.value === 'online')

async function prepare() {
  const session = getStoredServerSession()
  if (session?.employeeId) employeeId.value = session.employeeId
  if (!employeeId.value) employeeId.value = employees.value[0]?.id ?? ''
  if (props.projectId) formProjectId.value = props.projectId
  if (!formProjectId.value) formProjectId.value = projects.value[0]?.id ?? ''
  tasks.value = props.projectId ? await taskService.byProject(props.projectId) : []
  if (props.taskId && !picked.value.includes(props.taskId)) picked.value = [props.taskId]
}
onMounted(() => void prepare())
watch(() => [props.open, props.projectId, props.taskId], () => { if (props.open) void prepare() })
watch(formProjectId, async (pid) => {
  tasks.value = pid ? await taskService.byProject(pid) : []
  picked.value = picked.value.filter((id) => tasks.value.some((t) => t.id === id))
})

function toggleTask(id: string) {
  picked.value = picked.value.includes(id) ? picked.value.filter((x) => x !== id) : [...picked.value, id]
}

async function submit() {
  if (busy.value) return
  if (!formProjectId.value) return err('请选择所属项目')
  if (!employeeId.value) return err('请选择填报人')
  const h = Number(hours.value)
  if (!(h > 0) || h > 24) return err('工时需在 0.5–24 小时之间')
  const contentErr = reportContentError(content.value)
  if (contentErr) return err(contentErr)

  const body = {
    projectId: formProjectId.value,
    employeeId: employeeId.value,
    date: date.value,
    location: location.value.trim(),
    content: content.value.trim(),
    taskIds: picked.value.slice(),
    startTime: '',
    endTime: '',
    hours: h,
    problems: problems.value.trim(),
    planTomorrow: plan.value.trim(),
    photoIds: [] as string[],
  }

  busy.value = true
  try {
    if (!online.value) {
      await enqueueReport(body)
      ok('当前离线，日报已存本机，联网后自动补交')
    } else {
      try {
        await reportService.create(body)
        ok('日报已提交，工时成本将自动核算')
      } catch (e) {
        await enqueueReport(body)
        ok('网络异常，日报已存本机，联网后自动补交')
      }
    }
    content.value = ''
    location.value = ''
    problems.value = ''
    plan.value = ''
    picked.value = []
    emit('saved')
    emit('close')
    if (online.value) void flushQueue()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <GlassModal :open="open" title="快速日报" subtitle="只填今天干了什么，项目和工时自动带出" width="560px" @close="emit('close')">
    <div class="grid gap-3 sm:grid-cols-2">
      <GlassField label="项目" required>
        <GlassInput v-model="formProjectId" :options="projectOptions" />
      </GlassField>
      <GlassField label="填报人" required>
        <GlassInput v-model="employeeId" :options="employeeOptions" />
      </GlassField>
      <GlassField label="日期">
        <GlassInput v-model="date" type="date" />
      </GlassField>
      <GlassField label="工时（小时）">
        <GlassInput v-model="hours" type="number" />
      </GlassField>
    </div>

    <GlassField label="今天的工作内容" required class="mt-3">
      <GlassInput
        v-model="content"
        type="textarea"
        :rows="3"
        placeholder="例：完成 3 号楼 2 层监控点位布线与熔接，共 12 个点；配合通电测试。"
      />
    </GlassField>

    <div v-if="tasks.length" class="mt-3">
      <div class="mb-1.5 text-[12px] font-medium text-ink-3">关联任务（可多选）</div>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="t in tasks"
          :key="t.id"
          type="button"
          class="rounded-full border px-2.5 py-1 text-[11.5px] transition-colors"
          :class="picked.includes(t.id) ? 'border-accent/60 bg-accent/10 text-accent' : 'border-glass-line-2 text-ink-3 hover:text-ink-1'"
          @click="toggleTask(t.id)"
        >
          {{ t.name }}
        </button>
      </div>
    </div>

    <button type="button" class="mt-3 text-[12px] text-ink-3 hover:text-ink-1" @click="moreOpen = !moreOpen">
      {{ moreOpen ? '收起地点 / 问题 / 明日计划 ▴' : '展开地点 / 问题 / 明日计划 ▾' }}
    </button>

    <div v-if="moreOpen" class="mt-2 grid gap-3 sm:grid-cols-2">
      <GlassField label="施工部位">
        <GlassInput v-model="location" placeholder="如 3 号楼 2 层 / 园区东侧" />
      </GlassField>
      <GlassField label="遇到的问题">
        <GlassInput v-model="problems" type="textarea" :rows="2" placeholder="缺料、现场协调、故障等（选填）" />
      </GlassField>
      <GlassField label="明日计划" :span="2">
        <GlassInput v-model="plan" type="textarea" :rows="2" placeholder="选填" />
      </GlassField>
    </div>

    <template #footer>
      <span class="mr-auto text-[11.5px]" :class="online ? 'text-ink-4' : 'text-warn'">
        {{ online ? '提交后会自动核算人工成本' : '当前离线，提交后先存本机' }}
      </span>
      <GlassButton variant="ghost" @click="emit('close')">取消</GlassButton>
      <GlassButton variant="primary" :loading="busy" @click="submit">提交日报</GlassButton>
    </template>
  </GlassModal>
</template>