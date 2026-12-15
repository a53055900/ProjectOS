<script setup lang="ts">
/** 施工任务：全局视图 + 多维筛选 + Excel 导出 */
import { computed, onMounted, ref, watch } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import TaskForm from '@/components/forms/TaskForm.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useReportFilter } from '@/composables/useReportFilter'
import { usePermission } from '@/composables/usePermission'
import { useNewIntent } from '@/composables/useNewIntent'
import { taskService } from '@/services/taskService'
import { PRIORITY, TASK_STATUS, labelOf, type Option } from '@/constants'
import { isOverdue, n2 } from '@/utils'
import type { Task, TaskStatus } from '@/models'
import { Download, Pencil, RotateCcw, Search, Trash2 } from '@lucide/vue'

const app = useAppStore()
const { empName, empOf, projName, projOptions } = useLookups()
const toast = useToast()
const { canEdit } = usePermission()

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})
const tasks = ref<Task[]>([])
const loading = ref(true)
const sheetOpen = ref(false)
const editing = ref<Partial<Task> | null>(null)

const PROJECT_FILTER = computed(() => [{ value: '', label: '全部项目' }, ...projOptions()])
const STATUS_DICT = Object.fromEntries(TASK_STATUS.map((s) => [s.value, s.label]))
const PRIORITY_DICT = Object.fromEntries(PRIORITY.map((s) => [s.value, s.label]))

/* ----------------------------- 多维筛选 + 导出 ----------------------------- */
const report = useReportFilter<Task>({
  title: '施工任务',
  source: () => tasks.value,
  keyword: (row, kw) =>
    [row.name, row.description].some((v) => (v ?? '').toLowerCase().includes(kw)),
  predicates: [
    { key: 'status', field: 'status', label: '状态', dict: STATUS_DICT },
    { key: 'priority', field: 'priority', label: '优先级', dict: PRIORITY_DICT },
    { key: 'projectId', field: 'projectId', label: '所属项目' },
    {
      key: 'overdue',
      field: 'dueDate' as keyof Task & string,
      label: '是否逾期',
      match: (row, v) => {
        if (!v) return true
        const isOd = row.status !== 'done' && isOverdue(row.dueDate)
        return v === 'yes' ? isOd : !isOd
      },
    },
    { key: 'dueDate', field: 'dueDate', type: 'dateRange', label: '截止日期' },
  ],
})
const filtered = report.filtered

const columns = [
  { key: 'name', label: '任务', width: '20%' },
  { key: 'project', label: '项目' },
  { key: 'owner', label: '负责人' },
  { key: 'status', label: '状态', align: 'center' as const },
  { key: 'progress', label: '进度', width: '150px' },
  { key: 'priority', label: '优先级', align: 'center' as const },
  { key: 'dueDate', label: '截止', width: '120px' },
  { key: 'action', label: '', width: '52px' },
]

async function load() {
  loading.value = true
  tasks.value = pid.value ? await taskService.byProject(pid.value) : await taskService.list()
  loading.value = false
}
onMounted(load)

/* 修复：切换项目筛选（全局当前项目）时重新加载列表 ——
   原实现只在 onMounted 加载一次，切项目后页面仍显示旧项目的任务 */
watch(pid, load)

/* 从工作台 / 快捷新增跳转过来时直接打开新增表单（/tasks?new=1） */
useNewIntent({ '1': openCreate })

function openCreate() {
  editing.value = { projectId: pid.value }
  sheetOpen.value = true
}
function openEdit(t: Task) {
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
    const { id, ...rest } = v as unknown as Task
    await taskService.update(id, rest)
    toast.ok('任务已更新')
  } else {
    await taskService.create({
      projectId: v.projectId ?? pid.value,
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
  await taskService.remove(t.id)
  toast.info('任务已删除')
  await load()
}

const PRIORITY_TONE = { high: 'risk', medium: 'warn', low: 'idle' } as const
const statusOpt = (s: TaskStatus) => TASK_STATUS.find((o: Option<TaskStatus>) => o.value === s) ?? TASK_STATUS[0]!
const overdue = (t: Task) => t.status !== 'done' && isOverdue(t.dueDate)

const STATUS_FILTER_OPTS = [{ value: '', label: '全部状态' }, ...TASK_STATUS.map((s) => ({ value: s.value, label: s.label }))]
const PRIORITY_FILTER_OPTS = [{ value: '', label: '全部优先级' }, ...PRIORITY.map((s) => ({ value: s.value, label: s.label }))]
const OVERDUE_OPTS = [
  { value: '', label: '全部任务' },
  { value: 'yes', label: '仅逾期' },
  { value: 'no', label: '未逾期' },
]

/* ----------------------------- 导出 ----------------------------- */
function doExport() {
  if (!filtered.value.length) {
    toast.warn('当前筛选条件下没有任务数据可导出')
    return
  }
  const filename = report.exportToExcel(
    (t) => ({
      任务: t.name,
      所属项目: projName(t.projectId),
      负责人: empName(t.ownerId),
      状态: STATUS_DICT[t.status] ?? t.status,
      进度: n2(t.progress),
      优先级: PRIORITY_DICT[t.priority] ?? t.priority,
      截止日期: t.dueDate || '',
      实际开始: t.startDate || '',
      实际结束: t.actualEndDate || '',
      是否逾期: overdue(t) ? '是' : '否',
      描述: t.description || '',
    }),
    {
      summary: [
        {
          项目: `${filtered.value.length} / ${tasks.value.length} 条任务`,
          已完成: filtered.value.filter((t) => t.status === 'done').length,
          进行中: filtered.value.filter((t) => t.status === 'doing').length,
          未开始: filtered.value.filter((t) => t.status === 'todo').length,
          逾期: filtered.value.filter((t) => overdue(t)).length,
          平均进度: n2(
            filtered.value.length
              ? filtered.value.reduce((a, t) => a + (t.progress ?? 0), 0) / filtered.value.length
              : 0,
          ),
        },
      ],
      remark: `当前项目 ${pid.value ? projName(pid.value) : '全部'} · 导出人 ${app.settings.operatorName || '系统'}`,
    },
  )
  toast.ok('已导出', filename)
}
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1680px] px-3 pb-6 sm:px-1">
    <PageHeader
      title="施工任务"
      :subtitle="`共 ${tasks.length} 条 · 已完成 ${tasks.filter((t) => t.status === 'done').length} 条 · 当前筛选 ${filtered.length} 条`"
    />

    <GlassCard padding="sm" class="mb-3">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="min-w-[180px] flex-1">
          <GlassInput
            v-model="report.filterState.keyword"
            size="sm"
            type="search"
            placeholder="搜索任务名 / 描述"
          >
            <template #icon><Search class="h-4 w-4" /></template>
          </GlassInput>
        </div>
        <GlassSegmented v-model="report.filterState.status" :options="STATUS_FILTER_OPTS" size="sm" scrollable />
        <GlassSegmented v-model="report.filterState.priority" :options="PRIORITY_FILTER_OPTS" size="sm" />
        <GlassSegmented v-model="report.filterState.overdue" :options="OVERDUE_OPTS" size="sm" />
        <GlassInput
          v-model="pid"
          size="sm"
          :options="PROJECT_FILTER"
          class="max-w-[160px]"
        />
      </div>
      <div class="mt-2.5 flex flex-wrap items-center gap-2.5">
        <span class="text-[11.5px] text-ink-3">截止日期</span>
        <GlassInput
          :model-value="report.getDateRange('dueDate')[0]"
          type="date"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('dueDate', [String(v ?? ''), report.getDateRange('dueDate')[1]])"
        />
        <span class="text-[11.5px] text-ink-4">至</span>
        <GlassInput
          :model-value="report.getDateRange('dueDate')[1]"
          type="date"
          size="sm"
          class="max-w-[150px]"
          @update:model-value="(v) => report.setDateRange('dueDate', [report.getDateRange('dueDate')[0], String(v ?? '')])"
        />
        <GlassButton size="xs" variant="ghost" @click="report.reset">
          <RotateCcw class="h-3.5 w-3.5" />重置筛选
        </GlassButton>
        <span class="ml-auto text-[11.5px] text-ink-3">共 {{ filtered.length }} / {{ tasks.length }} 条</span>
      </div>
    </GlassCard>

    <CrudTable
      :columns="columns"
      :rows="filtered"
      :loading="loading"
      :row-key="(r: Task) => r.id"
      :new-label="canEdit('task') ? '新增任务' : undefined"
      empty-text="暂无任务"
      @new="openCreate"
      @row-click="openEdit"
    >
      <template v-if="canEdit('task')" #actions>
        <GlassButton size="sm" variant="secondary" @click="doExport">
          <Download class="h-3.5 w-3.5" />导出 Excel
        </GlassButton>
      </template>
      <template #row="{ row }: { row: Task }">
        <td class="px-4 py-3">
          <div class="flex items-center gap-2">
            <span class="text-[13.5px] font-medium text-ink-1">{{ row.name }}</span>
            <span
              v-if="overdue(row)"
              class="rounded-full bg-risk/18 px-2 py-0.5 text-[10.5px] text-risk"
              >逾期</span
            >
          </div>
          <span v-if="row.status === 'doing'" class="text-[11px] text-accent">进行中</span>
        </td>
        <td class="px-4 py-3 text-ink-2">{{ projName(row.projectId) }}</td>
        <td class="px-4 py-3">
          <div class="flex items-center gap-1.5">
            <GlassAvatar :name="empName(row.ownerId)" :hue="empOf(row.ownerId)?.avatarHue ?? 210" :size="20" :ring="false" />
            <span class="text-ink-2">{{ empName(row.ownerId) }}</span>
          </div>
        </td>
        <td class="px-4 py-3 text-center">
          <GlassBadge :label="statusOpt(row.status).label" :tone="statusOpt(row.status).tone" size="xs" />
        </td>
        <td class="px-4 py-3">
          <div class="flex items-center gap-2">
            <div class="flex-1"><GlassProgress :value="row.progress" size="thin" /></div>
            <span class="t-num w-9 shrink-0 text-right text-[11.5px] text-ink-2">{{ row.progress }}%</span>
          </div>
        </td>
        <td class="px-4 py-3 text-center">
          <GlassBadge :label="labelOf(PRIORITY, row.priority) + '优先'" :tone="PRIORITY_TONE[row.priority]" size="xs" :dot="false" />
        </td>
        <td class="t-num px-4 py-3" :class="overdue(row) ? 'text-risk' : 'text-ink-3'">{{ row.dueDate }}</td>
        <td class="px-4 py-3 text-right">
          <button
            v-if="canEdit('task')"
            type="button"
            class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk"
            @click.stop="remove(row)"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </button>
        </td>
      </template>
      <template #card="{ row }: { row: Task }">
        <div class="glass rounded-[18px] p-3.5" @click="openEdit(row)">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="text-[13.5px] font-medium text-ink-1">{{ row.name }}</span>
                <span v-if="overdue(row)" class="rounded-full bg-risk/18 px-2 py-0.5 text-[10.5px] text-risk">逾期</span>
              </div>
              <p class="mt-0.5 text-[11.5px] text-ink-3">{{ projName(row.projectId) }}</p>
            </div>
            <div v-if="canEdit('task')" class="flex shrink-0 items-center gap-1">
              <button
                type="button"
                class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
                @click.stop="openEdit(row)"
              >
                <Pencil class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk"
                @click.stop="remove(row)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div class="mt-2 flex flex-wrap items-center gap-2">
            <GlassBadge :label="statusOpt(row.status).label" :tone="statusOpt(row.status).tone" size="xs" />
            <GlassBadge :label="labelOf(PRIORITY, row.priority) + '优先'" :tone="PRIORITY_TONE[row.priority]" size="xs" :dot="false" />
            <span class="t-num text-[11.5px] text-ink-3">截止 {{ row.dueDate }}</span>
          </div>
          <div class="mt-2 flex items-center gap-2">
            <div class="flex-1"><GlassProgress :value="row.progress" size="thin" /></div>
            <span class="t-num w-9 shrink-0 text-right text-[11.5px] text-ink-2">{{ row.progress }}%</span>
          </div>
        </div>
      </template>
    </CrudTable>

    <GlassSheet
      :open="sheetOpen"
      :title="editing?.id ? '编辑任务' : '新增任务'"
      :subtitle="projName(pid)"
      size="auto"
      @close="sheetOpen = false"
    >
      <TaskForm ref="taskForm" v-model="editing" :project-id="pid" />
      <template #footer>
        <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>
