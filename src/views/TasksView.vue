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

/* ----------------------------- 看板视图 ----------------------------- */
/**
 * 表格回答「有哪些任务」，看板回答「现在卡在哪一步」。
 * 默认给看板：施工任务绝大多数时候是推进流程，不是查台账。
 * 已取消不进列（放到表格里查），否则四列变五列，手机上一屏滑不完。
 */
const VIEW_KEY = 'projectos.tasks.view'
/* 桌面次要筛选默认收起 */
const moreOpen = ref(false)
const viewMode = ref<'board' | 'table'>((localStorage.getItem(VIEW_KEY) as 'board' | 'table') || 'board')
watch(viewMode, (v) => {
  try {
    localStorage.setItem(VIEW_KEY, v)
  } catch {
    /* 隐私模式忽略 */
  }
})

const BOARD_COLUMNS: { status: TaskStatus; label: string; color: string }[] = [
  { status: 'todo', label: '未开始', color: '#8E8E93' },
  { status: 'doing', label: '进行中', color: '#0A84FF' },
  { status: 'paused', label: '暂停', color: '#FF9F0A' },
  { status: 'done', label: '已完成', color: '#30D158' },
]
const board = computed(() =>
  BOARD_COLUMNS.map((c) => ({ ...c, rows: filtered.value.filter((t) => t.status === c.status) })),
)

const dragId = ref('')
const dropTarget = ref<TaskStatus | ''>('')

/**
 * 手机端看板是横向滑动的，四列里如果只有最后一列有任务，
 * 一打开就是两屏空白，看着像「任务没了」。所以：
 * 1) 手机上给一排状态切换条，带条数，点一下直接滚到那列；
 * 2) 进入页面时默认滚到第一个有内容的列。
 */
const boardEl = ref<HTMLElement | null>(null)
const activeCol = ref<TaskStatus>('todo')

function scrollToColumn(status: TaskStatus, smooth = true) {
  activeCol.value = status
  const wrap = boardEl.value
  if (!wrap) return
  const col = wrap.querySelector<HTMLElement>(`[data-status="${status}"]`)
  if (!col) return
  const delta = col.getBoundingClientRect().left - wrap.getBoundingClientRect().left
  wrap.scrollTo({ left: Math.max(0, wrap.scrollLeft + delta), behavior: smooth ? 'smooth' : 'auto' })
}

function focusFirstFilledColumn() {
  if (window.innerWidth >= 1024) return
  const first = board.value.find((c) => c.rows.length)
  if (first) scrollToColumn(first.status, false)
}

/** 手滑到哪一列，顶部状态条就跟到哪一列 */
function onBoardScroll() {
  const wrap = boardEl.value
  if (!wrap || window.innerWidth >= 1024) return
  let best = activeCol.value
  let min = Infinity
  const base = wrap.getBoundingClientRect().left
  for (const c of board.value) {
    const el = wrap.querySelector<HTMLElement>(`[data-status="${c.status}"]`)
    if (!el) continue
    // 用 rect 差值算，offsetLeft 会带上页面 padding，容易偏一列
    const d = Math.abs(el.getBoundingClientRect().left - base)
    if (d < min) {
      min = d
      best = c.status
    }
  }
  // 只有某列真正贴住左边缘（<40px）才算「切到这列」，避免两列都没对齐时乱跳
  if (min < 40) activeCol.value = best
}

watch(
  () => [viewMode.value, filtered.value.length, board.value.map((c) => c.rows.length).join(',')],
  () => requestAnimationFrame(focusFirstFilledColumn),
)

function onDragStart(e: DragEvent, t: Task) {
  if (!canManageTasks.value) return
  dragId.value = t.id
  dropTarget.value = ''
  e.dataTransfer?.setData('text/plain', t.id)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}

function onDragOver(status: TaskStatus) {
  if (!canManageTasks.value || !dragId.value) return
  dropTarget.value = status
}

async function onDrop(status: TaskStatus) {
  const id = dragId.value
  const target = dropTarget.value
  dragId.value = ''
  dropTarget.value = ''
  if (!id || !target) return
  const t = tasks.value.find((x) => x.id === id)
  if (!t || t.status === status) return
  await moveTask(t, status)
}

/** 拖拽与手机端下拉共用：改状态走同一条 taskService.update，留痕口径与表单编辑一致 */
async function moveTask(t: Task, status: TaskStatus) {
  if (!canManageTasks.value || t.status === status) return
  try {
    if (status === 'done') {
      /* 走 setProgress：完成时自动写入实际完成日，甘特图「晚收工」才算得出来 */
      await taskService.setProgress(t.id, 100)
      if (t.status !== 'done') await taskService.update(t.id, { status: 'done' })
    } else {
      await taskService.update(t.id, { status })
    }
    toast.ok(`「${t.name}」已移到「${statusOpt(status).label}」`)
    await load()
  } catch (e) {
    toast.err('修改状态失败', e instanceof Error ? e.message : undefined)
  }
}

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

    <GlassCard variant="solid" padding="sm" class="mb-3">
      <!-- 搜索 + 视图切换：看板推进 / 表格查账 -->
      <div class="flex flex-wrap items-center gap-2">
        <GlassInput
          v-model="report.filterState.keyword"
          size="sm"
          type="search"
          placeholder="搜索任务名 / 描述"
          class="min-w-0 flex-1 sm:w-auto sm:max-w-[280px]"
        >
          <template #icon><Search class="h-4 w-4" /></template>
        </GlassInput>
        <div class="ml-auto shrink-0">
          <GlassSegmented
            v-model="viewMode"
            :options="[
              { value: 'board', label: '看板' },
              { value: 'table', label: '表格' },
            ]"
            size="sm"
          />
        </div>
      </div>

      <!-- 状态：桌面用分段；手机并进筛选抽屉，首屏只留一个「筛选」按钮 -->
      <div class="mt-2.5 hidden flex-wrap items-center gap-2.5 sm:flex">
        <GlassSegmented v-model="report.filterState.status" :options="STATUS_FILTER_OPTS" size="sm" scrollable />
        <!-- 桌面次要条件默认收起：三行筛选条会把看板挤下去，而看板才是这页的主角 -->
        <button
          type="button"
          class="focus-ring ml-auto shrink-0 rounded-full px-2.5 py-1 text-[12px] text-ink-3 transition-colors hover:text-ink-1"
          :aria-expanded="moreOpen"
          @click="moreOpen = !moreOpen"
        >
          更多筛选<template v-if="advCount">（{{ advCount }}）</template>
          <span class="ml-0.5 inline-block transition-transform" :class="moreOpen ? 'rotate-180' : ''">⌄</span>
        </button>
      </div>

      <!-- 次要条件：手机自带折叠，桌面跟随「更多筛选」 -->
      <div class="mt-2 sm:mt-2.5" :class="moreOpen ? 'block' : 'hidden max-sm:block'">
        <MobileFilterGroup :count="advCount" @reset="report.reset">
          <GlassInput
            v-model="report.filterState.status"
            :options="STATUS_FILTER_OPTS"
            size="sm"
            placeholder="全部状态"
            class="sm:hidden"
          />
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

    <!-- 看板：4 列，拖拽改状态；手机端横向滑动 + 卡片内下拉 -->
    <div v-if="viewMode === 'board'" class="board-tabs lg:hidden" role="tablist" aria-label="按状态切换看板">
      <button
        v-for="c in board"
        :key="c.status"
        type="button"
        role="tab"
        :aria-selected="activeCol === c.status"
        :class="{ 'is-active': activeCol === c.status }"
        @click="scrollToColumn(c.status)"
      >
        <i :style="{ background: c.color }" />{{ c.label }}<span class="t-num">{{ c.rows.length }}</span>
      </button>
    </div>
    <div ref="boardEl" v-if="viewMode === 'board'" class="board no-scrollbar" aria-label="任务看板" @scroll.passive="onBoardScroll">
      <section
        v-for="c in board"
        :key="c.status"
        class="board-col"
        :data-status="c.status"
        :class="{ 'is-over': dropTarget === c.status }"
        @dragover.prevent="onDragOver(c.status)"
        @dragleave="dropTarget === c.status && (dropTarget = '')"
        @drop.prevent="onDrop(c.status)"
      >
        <header class="board-col-head">
          <i :style="{ background: c.color }" />
          <strong>{{ c.label }}</strong>
          <span class="t-num">{{ c.rows.length }}</span>
        </header>

        <div class="board-col-body">
          <article
            v-for="t in c.rows"
            :key="t.id"
            class="board-card"
            :draggable="canManageTasks"
            @dragstart="onDragStart($event, t)"
            @dragend="dragId = ''; dropTarget = ''"
            @click="openEdit(t)"
          >
            <div class="flex items-start justify-between gap-2">
              <p class="board-card-title">{{ t.name }}</p>
              <span v-if="overdue(t)" class="board-flag">逾期</span>
            </div>
            <p class="board-card-proj">{{ projName(t.projectId) }}</p>

            <div class="board-card-foot">
              <GlassAvatar
                :name="empName(t.ownerId)"
                :hue="empOf(t.ownerId)?.avatarHue ?? 210"
                :size="18"
                :ring="false"
              />
              <span class="min-w-0 flex-1 truncate">{{ empName(t.ownerId) }}</span>
              <span class="t-num" :class="overdue(t) ? 'text-risk' : ''">{{ (t.dueDate || '').slice(5) || '无截止' }}</span>
            </div>

            <div class="board-card-meta">
              <GlassBadge
                :label="labelOf(PRIORITY, t.priority) + '优先'"
                :tone="PRIORITY_TONE[t.priority]"
                size="xs"
                :dot="false"
              />
              <span class="t-num">{{ t.progress }}%</span>
            </div>

            <!-- 手机没有拖拽：用下拉改状态，目标一致，只是操作方式不同 -->
            <select
              v-if="canManageTasks"
              class="board-move"
              :value="t.status"
              :aria-label="`调整「${t.name}」的状态`"
              @click.stop
              @change="moveTask(t, ($event.target as HTMLSelectElement).value as TaskStatus)"
            >
              <option v-for="s in TASK_STATUS" :key="s.value" :value="s.value">{{ s.label }}</option>
            </select>
          </article>

          <p v-if="!c.rows.length" class="board-empty">
            {{ c.status === 'done' ? '还没有完成的任务' : '拖到这里' }}
          </p>
        </div>
      </section>
    </div>

    <CrudTable
      v-else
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
            class="h-4 w-4 cursor-pointer rounded-[8px] accent-[var(--color-accent)]"
            :checked="selected.has(row.id)"
            :aria-label="`选择任务 ${row.name}`"
            @click.stop
            @change="toggleSel(row.id)"
          />
        </td>
        <td class="px-4 py-3">
          <div class="flex items-center gap-2">
            <span class="text-[13px] font-medium text-ink-1">{{ row.name }}</span>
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
            class="grid h-8 w-8 place-items-center rounded-[12px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk"
            @click.stop="remove(row)"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </button>
        </td>
      </template>
      <template #card="{ row }: { row: Task }">
        <div
          class="glass rounded-[16px] p-3.5 transition-shadow"
          :class="selectMode && selected.has(row.id) ? 'ring-2 ring-accent/70' : ''"
          @click="selectMode ? toggleSel(row.id) : openEdit(row)"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="text-[13px] font-medium text-ink-1">{{ row.name }}</span>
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
                class="grid h-8 w-8 place-items-center rounded-[12px] text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
                @click.stop="openEdit(row)"
              >
                <Pencil class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="grid h-8 w-8 place-items-center rounded-[12px] text-ink-3 transition-colors hover:bg-risk/15 hover:text-risk"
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
          class="flex flex-col gap-2 rounded-[16px] border border-glass-line px-3 py-2.5 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:flex-row sm:items-center"
          style="background: var(--dropdown-bg)"
        >
          <div class="flex items-center gap-2">
            <span class="text-[13px] text-ink-1">已选 <span class="t-num font-semibold">{{ selCount }}</span> 项</span>
            <button type="button" class="text-[12px] text-accent" @click="toggleSelAll">
              {{ selCount === filtered.length ? '取消全选' : '全选本页' }}
            </button>
            <button
              type="button"
              class="ml-auto text-[12px] text-ink-3 hover:text-ink-1 sm:hidden"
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
              class="ml-auto hidden text-[12px] text-ink-3 hover:text-ink-1 sm:block"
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

<style scoped>
/* 看板：桌面四等分，手机横向滑动（每列 78vw，露出一截下一列，让人知道可以划） */
.board {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(232px, 78vw);
  gap: 12px;
  align-items: start;
  overflow-x: auto;
  padding-bottom: 8px;
  scroll-snap-type: x mandatory;
}
.board-col {
  scroll-snap-align: start;
}
/* 手机端状态切换条：四列里只有一列有活时，一打开不至于两屏空白 */
.board-tabs {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 8px;
  scrollbar-width: none;
}
.board-tabs::-webkit-scrollbar { display: none; }
.board-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: 0 0 auto;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--color-glass-line);
  background: var(--color-nv-1);
  font-size: 13px;
  color: var(--color-ink-2);
}
.board-tabs button i {
  width: 6px;
  height: 6px;
  border-radius: 999px;
}
.board-tabs button .t-num {
  font-variant-numeric: tabular-nums;
  color: var(--color-ink-4);
}
.board-tabs button.is-active {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: #fff;
}
.board-tabs button.is-active i { background: #fff !important; }
.board-tabs button.is-active .t-num { color: rgba(255, 255, 255, 0.85); }
@media (min-width: 1024px) {
  .board {
    grid-auto-columns: minmax(0, 1fr);
    overflow: visible;
  }
}
.board-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 150px;
  padding: 10px;
  border: 0.5px solid transparent;
  border-radius: 18px;
  background: var(--color-nv-1);
  transition: background-color 0.18s ease, border-color 0.18s ease;
}
.board-col.is-over {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}
.board-col-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px 2px;
}
.board-col-head i {
  width: 6px;
  height: 6px;
  border-radius: 999px;
}
.board-col-head strong {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-ink-1);
}
.board-col-head span {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--color-ink-3);
}
.board-col-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.board-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 11px 26px;
  border: 0.5px solid var(--color-glass-line);
  border-radius: 14px;
  background: var(--color-bg-raise);
  cursor: pointer;
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}
.board-card[draggable='true'] {
  cursor: grab;
}
.board-card:hover {
  transform: translateY(-1px);
  box-shadow: var(--shadow-float);
}
.board-card-title {
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--color-ink-1);
}
.board-flag {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-risk) 16%, transparent);
  font-size: 11px;
  color: var(--color-risk);
}
.board-card-proj {
  font-size: 11.5px;
  color: var(--color-ink-3);
}
.board-card-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--color-ink-3);
}
.board-card-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--color-ink-3);
}
/* 底部状态下拉：透明底、无边框，只在需要时露出「这是一次可点的移动」 */
.board-move {
  position: absolute;
  right: 8px;
  bottom: 6px;
  max-width: 92px;
  padding: 0;
  border: 0;
  background: transparent;
  font-size: 11px;
  color: var(--color-ink-4);
  cursor: pointer;
  text-align: right;
}
.board-move:hover {
  color: var(--color-accent);
}
.board-empty {
  padding: 18px 4px;
  font-size: 12px;
  text-align: center;
  color: var(--color-ink-4);
}
</style>
