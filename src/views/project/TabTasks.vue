<script setup lang="ts">
/** 项目任务：列表 + 进度调整 + 新增/编辑 + 拖动排序 */
import { computed, onMounted, ref } from 'vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import TaskForm from '@/components/forms/TaskForm.vue'
import { taskService } from '@/services/taskService'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { PRIORITY, TASK_STATUS, labelOf, type Option } from '@/constants'
import { isOverdue } from '@/utils'
import type { Project, Task, TaskStatus } from '@/models'
import { getStoredServerSession } from '@/data/serverSession'
import { GripVertical, Pencil, Plus, Trash2 } from '@lucide/vue'

const props = defineProps<{ projectId: string; project: Project }>()
const { empName, empOf } = useLookups()
const toast = useToast()
const session = getStoredServerSession()
const isWorker = session?.role === 'worker'
const employeeId = session?.employeeId ?? ''

const tasks = ref<Task[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const filter = ref<TaskStatus | 'all'>('all')
const sheetOpen = ref(false)
const editing = ref<Partial<Task> | null>(null)
const dragId = ref<string>('')

const FILTERS = [{ value: 'all', label: '全部' }, ...TASK_STATUS.map((s) => ({ value: s.value, label: s.label }))]

const list = computed(() =>
  filter.value === 'all' ? tasks.value : tasks.value.filter((t) => t.status === filter.value),
)

async function load() {
  loading.value = true
  error.value = null
  try {
  tasks.value = await taskService.byProject(props.projectId)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function openCreate() {
  if (isWorker) return
  editing.value = { projectId: props.projectId }
  sheetOpen.value = true
}
function openEdit(t: Task) {
  if (isWorker && t.ownerId !== employeeId && !(t.memberIds ?? []).includes(employeeId)) {
    toast.info('该任务未分配给你，只能查看')
    return
  }
  editing.value = { ...t }
  sheetOpen.value = true
}

const taskForm = ref<InstanceType<typeof TaskForm> | null>(null)

async function save() {
  const v = editing.value
  if (!v || !taskForm.value?.validate()) {
    toast.warn('请完善必填项')
    return
  }
  if (v.id) {
    if (isWorker) {
      await taskService.setProgress(v.id, Number(v.progress ?? 0))
      toast.ok('任务进度已更新')
      sheetOpen.value = false
      editing.value = null
      await load()
      return
    }
    const { id, ...rest } = v as Task
    await taskService.update(id, rest as Partial<Task>)
    toast.ok('任务已更新')
  } else {
    await taskService.create({
      projectId: props.projectId,
      name: v.name,
      ownerId: v.ownerId ?? '',
      memberIds: v.memberIds ?? [],
      startDate: v.startDate ?? '',
      dueDate: v.dueDate ?? '',
      status: v.status ?? 'todo',
      progress: v.progress ?? 0,
      priority: v.priority ?? 'medium',
      description: v.description,
      order: tasks.value.length,
    } as Omit<Task, 'id' | 'createdAt' | 'updatedAt'>)
    toast.ok('任务已创建')
  }
  sheetOpen.value = false
  editing.value = null
  await load()
}

async function remove(t: Task) {
  if (isWorker) return
  await taskService.remove(t.id)
  toast.info('任务已删除')
  await load()
}

async function setProgress(t: Task, v: number) {
  if (isWorker && t.ownerId !== employeeId && !(t.memberIds ?? []).includes(employeeId)) return
  await taskService.setProgress(t.id, v)
  await load()
}

/* 拖动排序 */
function onDragStart(id: string) {
  dragId.value = id
}
function onDrop(targetId: string) {
  if (!dragId.value || dragId.value === targetId) return
  const ids = tasks.value.map((t) => t.id)
  const from = ids.indexOf(dragId.value)
  const to = ids.indexOf(targetId)
  ids.splice(to, 0, ids.splice(from, 1)[0]!)
  tasks.value = ids.map((id) => tasks.value.find((t) => t.id === id)!)
  void taskService.reorder(ids)
  dragId.value = ''
}

const PRIORITY_TONE = { high: 'risk', medium: 'warn', low: 'idle' } as const
const statusOpt = (s: TaskStatus) => TASK_STATUS.find((o: Option<TaskStatus>) => o.value === s) ?? TASK_STATUS[0]!
</script>

<template>
  <GlassCard padding="lg">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="t-display text-[15px] font-semibold text-ink-1">施工任务</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-3">
            共 {{ tasks.length }} 条 · 已完成 {{ tasks.filter((t) => t.status === 'done').length }} 条
          </p>
        </div>
        <div class="flex items-center gap-2">
          <GlassSegmented v-model="filter" :options="FILTERS" size="sm" />
          <GlassButton v-if="!isWorker" variant="primary" size="sm" @click="openCreate">
            <Plus class="h-4 w-4" :stroke-width="2.4" />新增任务
          </GlassButton>
        </div>
      </div>
    </template>

    <GlassSkeleton v-if="loading" :lines="5" />
    <GlassEmpty v-else-if="!list.length" text="暂无任务" hint="点击右上角新增任务" />

    <ul v-else class="space-y-2">
      <li
        v-for="t in list"
        :key="t.id"
        :draggable="!isWorker"
        class="group rounded-[18px] bg-nv-1 p-3.5 transition-colors hover:bg-nv-3"
        :class="dragId === t.id ? 'opacity-40' : ''"
        @dragstart="!isWorker && onDragStart(t.id)"
        @dragover.prevent
        @drop="!isWorker && onDrop(t.id)"
      >
        <div class="flex items-start gap-3">
          <GripVertical v-if="!isWorker" class="mt-1 h-4 w-4 shrink-0 cursor-grab text-ink-4 opacity-0 transition-opacity group-hover:opacity-100" />

          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[13.5px] font-medium text-ink-1">{{ t.name }}</span>
              <GlassBadge :label="statusOpt(t.status).label" :tone="statusOpt(t.status).tone" size="xs" />
              <GlassBadge :label="labelOf(PRIORITY, t.priority) + '优先'" :tone="PRIORITY_TONE[t.priority]" size="xs" :dot="false" />
              <span
                v-if="t.status !== 'done' && isOverdue(t.dueDate)"
                class="rounded-full bg-risk/18 px-2 py-0.5 text-[10.5px] text-risk"
                >逾期</span
              >
            </div>

            <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-ink-3">
              <span class="inline-flex items-center gap-1.5">
                <GlassAvatar :name="empName(t.ownerId)" :hue="empOf(t.ownerId)?.avatarHue ?? 210" :size="18" :ring="false" />
                {{ empName(t.ownerId) }}
              </span>
              <span class="t-num">{{ t.startDate }} → {{ t.dueDate }}</span>
              <span v-if="t.memberIds?.length" class="text-ink-4">协作 {{ t.memberIds.length }} 人</span>
            </div>

            <div class="mt-2.5 flex items-center gap-3">
              <div class="flex-1"><GlassProgress :value="t.progress" size="thin" /></div>
              <span class="t-num w-9 shrink-0 text-right text-[11.5px] text-ink-2">{{ t.progress }}%</span>
              <input
                type="range"
                min="0"
                max="100"
                :value="t.progress"
                :class="isWorker ? 'w-28 accent-[#0A84FF]' : 'hidden w-24 accent-[#0A84FF] sm:block'"
                title="拖动调整进度"
                :disabled="isWorker && t.ownerId !== employeeId && !(t.memberIds ?? []).includes(employeeId)"
                @change="setProgress(t, Number(($event.target as HTMLInputElement).value))"
              />
            </div>
          </div>

          <div v-if="!isWorker" class="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
            <button
              type="button"
              class="focus-ring grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
              @click="openEdit(t)"
            >
              <Pencil class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="focus-ring grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk"
              @click="remove(t)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </li>
    </ul>
  </GlassCard>

  <GlassSheet
    :open="sheetOpen"
    :title="isWorker ? '更新任务进度' : editing?.id ? '编辑任务' : '新增任务'"
    :subtitle="project.name"
    size="auto"
    @close="sheetOpen = false"
  >
    <TaskForm ref="taskForm" v-model="editing" :project-id="projectId" :progress-only="isWorker" />
    <template #footer>
      <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
      <GlassButton variant="primary" @click="save">保存</GlassButton>
    </template>
  </GlassSheet>
</template>
