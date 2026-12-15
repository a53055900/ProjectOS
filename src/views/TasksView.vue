<script setup lang="ts">
/** 施工任务：全局视图 + 多维筛选 + Excel 导出 */
import { computed, onMounted, ref, watch } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import MobileFilterGroup from '@/components/glass/MobileFilterGroup.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSheet from '@/components/glass/GlassSheet.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import TaskForm from '@/components/forms/TaskForm.vue'
import { useAppStore } from '@/stores/app'
import { useLookups } from '@/composables/useLookups'
import { useToast } from '@/composables/useToast'
import { useReportFilter } from '@/composables/useReportFilter'
import { usePermission } from '@/composables/usePermission'
import { useNewIntent } from '@/composables/useNewIntent'
import { getStoredServerSession } from '@/data/serverSession'
import { taskService } from '@/services/taskService'
import { PRIORITY, TASK_STATUS, labelOf } from '@/constants'
import { isOverdue, n2 } from '@/utils'
import type { Task, TaskStatus } from '@/models'
import { Check, CheckSquare, Download, Pencil, RotateCcw, Search, Trash2 } from '@lucide/vue'

const app = useAppStore()
const { empName, empOf, projName, projOptions } = useLookups()
const toast = useToast()
const { canEdit } = usePermission()
const serverSession = getStoredServerSession()
const isWorker = serverSession?.role === 'worker'
const workerEmployeeId = serverSession?.employeeId ?? ''
const canManageTasks = computed(() => canEdit('task') && !isWorker)

const pid = computed<string>({
  get: () => app.settings.currentProjectId,
  set: (v) => void app.setCurrentProject(v),
})
const tasks = ref<Task[]>([])
const loading = ref(true)
const loadError = ref('')

/* ---- 批量操作：勾选后统一改状态 / 删除，改状态与删除都要二次确认 ---- */
const selected = ref<Set<string>>(new Set())
/** 手机端没有常显的勾选列：由页头「批量」进入选择模式，点卡片即勾选 */
const selectMode = ref(false)
const selCount = computed(() => selected.value.size)
const batchOpen = ref(false)
const batchKind = ref<'status' | 'remove'>('status')
const batchStatus = ref<TaskStatus>('done')

function toggleSel(id: string) {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}
function toggleSelAll() {
  selected.value = selected.value.size === filtered.value.length ? new Set() : new Set(filtered.value.map((t) => t.id))
}
function clearSel() {
  selected.value = new Set()
  selectMode.value = false
}
function toggleSelectMode() {
  selectMode.value = !selectMode.value
  if (!selectMode.value) selected.value = new Set()
}
function askBatch(kind: 'status' | 'remove') {
  if (!selCount.value) return
  batchKind.value = kind
  batchOpen.value = true
}
async function runBatch() {
  const ids = [...selected.value]
  batchOpen.value = false
  try {
    if (batchKind.value === 'remove') {
      for (const id of ids) await taskService.remove(id)
      toast.ok(`已删除 ${ids.length} 个任务`)
    } else {
      for (const id of ids) await taskService.update(id, { status: batchStatus.value, progress: batchStatus.value === 'done' ? 100 : undefined })
      toast.ok(`已把 ${ids.length} 个任务改为「${statusOpt(batchStatus.value).label}」`)
    }
    clearSel()
    await load()
  } catch (e) {
    toast.err('批量操作失败', e instanceof Error ? e.message : undefined)
  }
}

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

/** 已启用的次要筛选数（项目与日期区间才算，避免默认值误报） */
const advCount = computed(() => {
  const st = report.filterState
  let n = 0
  if (String(st.priority ?? '')) n++
  if (String(st.overdue ?? '')) n++
  const [d0, d1] = report.getDateRange('dueDate')
  if (d0 || d1) n++
  return n
})

const columns = [
  { key: 'sel', label: '', width: '40px' },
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
  loadError.value = ''
  try {
    tasks.value = pid.value ? await taskService.byProject(pid.value) : await taskService.list()
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '请稍后重试'
  } finally {
    loading.value = false
  }
}
onMounted(load)

/* 修复：切换项目筛选（全局当前项目）时重新加载列表 ——
   原实现只在 onMounted 加载一次，切项目后页面仍显示旧项目的任务 */
watch(pid, load)

/* 从工作台 / 快捷新增跳转过来时直接打开新增表单（/tasks?new=1） */
useNewIntent({ '1': openCreate })

function openCreate() {
  if (!canManageTasks.value) return
  // 新增时给状态/优先级默认值，否则原生 select 没有可匹配项会显示成空白
  editing.value = { projectId: pid.value, status: 'todo', priority: 'medium' }
  sheetOpen.value = true
}
function openEdit(t: Task) {
  if (isWorker && t.ownerId !== workerEmployeeId && !(t.memberIds ?? []).includes(workerEmployeeId)) {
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
  if (v.id && isWorker) {
    await taskService.setProgress(v.id, Number(v.progress ?? 0))
    toast.ok('任务进度已更新')
  } else if (v.id) {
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
const statusOpt = (s: TaskStatus) => TASK_STATUS.find((o) => o.value === s) ?? TASK_STATUS[0]!
const overdue = (t: Task) => t.status !== 'done' && isOverdue(t.dueDate)

const STATUS_FILTER_OPTS = [{ value: '', label: '全部状态' }, ...TASK_STATUS.map((s) => ({ value: s.value, label: s.label }))]
const PRIORITY_FILTER_OPTS = [{ value: '', label: '全部优先级' }, ...PRIORITY.map((s) => ({ value: s.value, label: s.label }))]
const OVERDUE_OPTS = [
  { value: '', label: '全部任务' },
  { value: 'yes', label: '仅逾期' },
  { value: 'no', label: '未逾期' },
]

/* ----------------------------- 导出 ----------------------------- */
async function doExport() {
  if (!filtered.value.length) {
    toast.warn('当前筛选条件下没有任务数据可导出')
    return
  }
  const filename = await report.exportToExcel(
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
  <div class="page-surface anim-in">
    <PageHeader
      title="施工任务"
      :subtitle="`共 ${tasks.length} 条 · 已完成 ${tasks.filter((t) => t.status === 'done').length} 条 · 当前筛选 ${filtered.length} 条`">
      <template #actions>
        <GlassButton v-if="canManageTasks" variant="primary" size="sm" @click="openCreate">新增任务</GlassButton>
      </template>
    </PageHeader>

    <GlassCard padding="sm" class="mb-3">
      <!-- 搜索：手机占满一行 -->
      <GlassInput
        v-model="report.filterState.keyword"
        size="sm"
        type="search"
        placeholder="搜索任务名 / 描述"
        class="w-full sm:max-w-[280px]"
      >
        <template #icon><Search class="h-4 w-4" /></template>
      </GlassInput>

      <!-- 状态：手机用下拉，桌面用分段 -->
      <div class="mt-2 sm:hidden">
        <GlassInput v-model="report.filterState.status" :options="STATUS_FILTER_OPTS" size="sm" placeholder="全部状态" />
      </div>
      <div class="mt-2.5 hidden flex-wrap items-center gap-2.5 sm:flex">
        <GlassSegmented v-model="report.filterState.status" :options="STATUS_FILTER_OPTS" size="sm" scrollable />
      </div>

      <!-- 次要条件：手机折叠，桌面平铺 -->
      <div class="mt-2 sm:mt-2.5">
        <MobileFilterGroup :count="advCount" @reset="report.reset">
          <GlassSegmented v-model="report.filterState.priority" :options="PRIORITY_FILTER_OPTS" size="sm" class="max-sm:col-span-2" />
          <GlassSegmented v-model="report.filterState.overdue" :options="OVERDUE_OPTS" size="sm" class="max-sm:col-span-2" />
          <GlassInput v-model="pid" size="sm" :options="PROJECT_FILTER" class="max-sm:col-span-2 sm:max-w-[180px]" />
          <GlassInput
            :model-value="report.getDateRange('dueDate')[0]"
            type="date" accessible-name="任务截止日期从"
            size="sm"
            class="sm:max-w-[150px]"
            @update:model-value="(v) => report.setDateRange('dueDate', [String(v ?? ''), report.getDateRange('dueDate')[1]])"
          />
          <GlassInput
            :model-value="report.getDateRange('dueDate')[1]"
            type="date" accessible-name="任务截止日期至"
            size="sm"
            class="sm:max-w-[150px]"
            @update:model-value="(v) => report.setDateRange('dueDate', [report.getDateRange('dueDate')[0], String(v ?? '')])"
          />
          <GlassButton size="xs" variant="ghost" class="max-sm:hidden" @click="report.reset">
            <RotateCcw class="h-3.5 w-3.5" />重置筛选
          </GlassButton>
        </MobileFilterGroup>
      </div>
      <p class="mt-2 text-[12px] text-ink-3">共 <span class="t-num text-ink-2">{{ filtered.length }}</span> / {{ tasks.length }} 条</p>
    </GlassCard>

    <CrudTable
      :error="loadError"
      @retry="load"
      :columns="columns"
      :rows="filtered"
      :loading="loading"
      :row-key="(r: Task) => r.id"
      empty-text="暂无任务"
      @new="openCreate"
      @row-click="openEdit"
    >
      <template v-if="canManageTasks" #actions>
        <GlassButton size="sm" :variant="selectMode ? 'primary' : 'secondary'" @click="toggleSelectMode">
          <CheckSquare class="h-3.5 w-3.5" />{{ selectMode ? '退出批量' : '批量' }}
        </GlassButton>
        <GlassButton size="sm" variant="secondary" @click="doExport">
          <Download class="h-3.5 w-3.5" />导出 Excel
        </GlassButton>
      </template>
      <template #row="{ row }: { row: Task }">
        <td class="py-3 pl-4 pr-1">
          <input
            type="checkbox"
            class="h-4 w-4 cursor-pointer rounded-[5px] accent-[var(--color-accent)]"
            :checked="selected.has(row.id)"
            :aria-label="`选择任务 ${row.name}`"
            @click.stop
            @change="toggleSel(row.id)"
          />
        </td>
        <td class="px-4 py-3">
          <div class="flex items-center gap-2">
            <span class="text-[13.5px] font-medium text-ink-1">{{ row.name }}</span>
            <span
              v-if="overdue(row)"
              class="rounded-full bg-risk/18 px-2 py-0.5 text-[12px] text-risk"
              >逾期</span
            >
          </div>
          <span v-if="row.status === 'doing'" class="text-[12px] text-accent">进行中</span>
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
            <span class="t-num w-9 shrink-0 text-right text-[12px] text-ink-2">{{ row.progress }}%</span>
          </div>
        </td>
        <td class="px-4 py-3 text-center">
          <GlassBadge :label="labelOf(PRIORITY, row.priority) + '优先'" :tone="PRIORITY_TONE[row.priority]" size="xs" :dot="false" />
        </td>
        <td class="t-num px-4 py-3" :class="overdue(row) ? 'text-risk' : 'text-ink-3'">{{ row.dueDate }}</td>
        <td class="px-4 py-3 text-right">
          <button
            v-if="canManageTasks"
            type="button"
            class="grid h-8 w-8 place-items-center rounded-[11px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk"
            @click.stop="remove(row)"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </button>
        </td>
      </template>
      <template #card="{ row }: { row: Task }">
        <div
          class="glass rounded-[18px] p-3.5 transition-shadow"
          :class="selectMode && selected.has(row.id) ? 'ring-2 ring-accent/70' : ''"
          @click="selectMode ? toggleSel(row.id) : openEdit(row)"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="text-[13.5px] font-medium text-ink-1">{{ row.name }}</span>
                <span v-if="overdue(row)" class="rounded-full bg-risk/18 px-2 py-0.5 text-[12px] text-risk">逾期</span>
              </div>
              <p class="mt-0.5 text-[12px] text-ink-3">{{ projName(row.projectId) }}</p>
            </div>
            <button
              v-if="selectMode"
              type="button"
              class="grid h-7 w-7 shrink-0 place-items-center rounded-full border transition-colors"
              :class="selected.has(row.id) ? 'border-accent bg-accent text-white' : 'border-nv-5 text-transparent'"
              :aria-label="`选择任务 ${row.name}`"
            >
              <Check class="h-4 w-4" />
            </button>
            <div v-else-if="canManageTasks" class="flex shrink-0 items-center gap-1">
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
            <span class="t-num text-[12px] text-ink-3">截止 {{ row.dueDate }}</span>
          </div>
          <div class="mt-2 flex items-center gap-2">
            <div class="flex-1"><GlassProgress :value="row.progress" size="thin" /></div>
            <span class="t-num w-9 shrink-0 text-right text-[12px] text-ink-2">{{ row.progress }}%</span>
          </div>
        </div>
      </template>
    </CrudTable>

    <!-- 批量操作条：勾选后出现，操作前统一二次确认（挂到 body，避免被页面容器的 transform 困住） -->
    <Teleport to="body">
    <Transition name="v-slide-up">
      <div
        v-if="selCount && canManageTasks"
        class="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+86px)] left-1/2 z-[88] w-[min(680px,calc(100vw-24px))] -translate-x-1/2 lg:bottom-6"
      >
        <div
          class="flex flex-col gap-2 rounded-[18px] border border-glass-line px-3 py-2.5 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:flex-row sm:items-center"
          style="background: var(--dropdown-bg)"
        >
          <div class="flex items-center gap-2">
            <span class="text-[13px] text-ink-1">已选 <span class="t-num font-semibold">{{ selCount }}</span> 项</span>
            <button type="button" class="text-[12.5px] text-accent" @click="toggleSelAll">
              {{ selCount === filtered.length ? '取消全选' : '全选本页' }}
            </button>
            <button
              type="button"
              class="ml-auto text-[12.5px] text-ink-3 hover:text-ink-1 sm:hidden"
              @click="clearSel"
            >
              取消选择
            </button>
          </div>
          <div class="flex items-center gap-2 sm:ml-auto">
            <GlassSegmented
              v-model="batchStatus"
              size="sm"
              :options="[{ value: 'done', label: '已完成' }, { value: 'doing', label: '进行中' }, { value: 'paused', label: '暂停' }]"
            />
            <GlassButton size="sm" variant="primary" @click="askBatch('status')">改状态</GlassButton>
            <GlassButton size="sm" variant="ghost" @click="askBatch('remove')">删除</GlassButton>
            <button
              type="button"
              class="ml-auto hidden text-[12.5px] text-ink-3 hover:text-ink-1 sm:block"
              @click="clearSel"
            >
              取消选择
            </button>
          </div>
        </div>
      </div>
    </Transition>
    </Teleport>

    <GlassModal
      :open="batchOpen"
      :title="batchKind === 'remove' ? '确认删除任务' : '确认修改状态'"
      :subtitle="`将影响 ${selCount} 个任务，操作后不可撤销`"
      @close="batchOpen = false"
    >
      <p class="text-[13px] leading-relaxed text-ink-2">
        <template v-if="batchKind === 'remove'">删除后这些任务连同进度记录一起消失，只建议用于录错的任务。</template>
        <template v-else>
          把这 {{ selCount }} 个任务统一改为「{{ statusOpt(batchStatus).label }}」<span v-if="batchStatus === 'done'">，进度会一并置为 100%</span>。
        </template>
      </p>
      <template #footer>
        <GlassButton variant="ghost" @click="batchOpen = false">再想想</GlassButton>
        <GlassButton :variant="batchKind === 'remove' ? 'danger' : 'primary'" @click="runBatch">
          确认{{ batchKind === 'remove' ? '删除' : '修改' }}
        </GlassButton>
      </template>
    </GlassModal>

    <GlassSheet
      :open="sheetOpen"
      :title="isWorker ? '更新任务进度' : editing?.id ? '编辑任务' : '新增任务'"
      :subtitle="projName(pid)"
      size="auto"
      @close="sheetOpen = false"
    >
      <TaskForm ref="taskForm" v-model="editing" :project-id="pid" :progress-only="isWorker" />
      <template #footer>
        <GlassButton variant="ghost" @click="sheetOpen = false">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存</GlassButton>
      </template>
    </GlassSheet>
  </div>
</template>
