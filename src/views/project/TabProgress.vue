<script setup lang="ts">
/** 施工进度：阶段进度 + 依赖关系甘特图 + 关键路径（CPM） */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useToast } from '@/composables/useToast'
import dayjs from 'dayjs'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassProgress from '@/components/glass/GlassProgress.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import { taskService, computeCriticalPath } from '@/services/taskService'
import { useLookups } from '@/composables/useLookups'
import { TASK_STATUS, labelOf, type Option } from '@/constants'
import { fmtDate } from '@/utils'
import type { Project, Task, TaskStatus } from '@/models'

const props = defineProps<{ projectId: string; project: Project }>()
const { empName } = useLookups()

const tasks = ref<Task[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const toast = useToast()

onMounted(async () => {
  try {
    tasks.value = await taskService.byProject(props.projectId)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    toast.error('加载失败：' + msg)
  } finally {
    loading.value = false
  }
  await nextTick()
  measure()
})

/* ---------------- 甘特图时间轴 ---------------- */
const minDate = computed(() => {
  const all = [props.project.startDate, ...tasks.value.map((t) => t.startDate)]
  return dayjs(Math.min(...all.map((d) => dayjs(d).valueOf()))).startOf('month')
})
const maxDate = computed(() => {
  const all = [props.project.endDate, ...tasks.value.map((t) => t.dueDate)]
  return dayjs(Math.max(...all.map((d) => dayjs(d).valueOf()))).endOf('month')
})
const totalDays = computed(() => Math.max(1, maxDate.value.diff(minDate.value, 'day')))

const months = computed(() => {
  const out: { label: string; left: number; width: number }[] = []
  let cur = minDate.value
  while (cur.isBefore(maxDate.value)) {
    const next = cur.add(1, 'month').startOf('month')
    const start = cur.diff(minDate.value, 'day')
    const end = Math.min(next.diff(minDate.value, 'day'), totalDays.value)
    out.push({
      label: cur.format('YYYY-MM'),
      left: (start / totalDays.value) * 100,
      width: ((end - start) / totalDays.value) * 100,
    })
    cur = next
  }
  return out
})

function pos(date: string) {
  return (dayjs(date).diff(minDate.value, 'day') / totalDays.value) * 100
}
function barStyle(t: Task) {
  const left = Math.max(0, pos(t.startDate))
  const right = Math.min(100, pos(t.dueDate))
  // 延期判定：未完成 + 当前 > dueDate，或完成 > dueDate
  const today = dayjs()
  const isDelayed =
    t.status !== 'done' && today.isAfter(dayjs(t.dueDate)) ||
    t.status === 'done' && t.actualEndDate && dayjs(t.actualEndDate).isAfter(dayjs(t.dueDate))
  const isMilestone = !!t.milestone
  return {
    left: left + '%',
    width: Math.max(0.8, right - left) + '%',
    isDelayed,
    isMilestone,
  }
}
function statusColor(s: TaskStatus) {
  return (TASK_STATUS.find((o: Option<TaskStatus>) => o.value === s) ?? TASK_STATUS[0]!).color ?? '#8E8E93'
}

const todayLeft = computed(() => {
  const t = dayjs()
  if (t.isBefore(minDate.value) || t.isAfter(maxDate.value)) return null
  return (t.diff(minDate.value, 'day') / totalDays.value) * 100
})

/* ---------------- 关键路径（CPM） ---------------- */
const cpm = computed(() => computeCriticalPath(tasks.value))
const criticalSet = computed(() => new Set(cpm.value.criticalIds))
const isCritical = (id: string) => criticalSet.value.has(id)
const tasksById = computed(() => Object.fromEntries(tasks.value.map((t) => [t.id, t])))

const rows = computed(() => tasks.value.filter((t) => t.status !== 'canceled'))
const showDeps = ref(true)

/* ---------------- 依赖箭头（测量坐标） ---------------- */
const scrollEl = ref<HTMLElement | null>(null)
const rowEls = new Map<string, HTMLElement>()
const labelW = ref(168)
const plotW = ref(640)
const tick = ref(0)

function measure() {
  const el = scrollEl.value
  if (!el) return
  const labelCell = el.querySelector('[data-label]') as HTMLElement | null
  const plotCell = el.querySelector('[data-plot]') as HTMLElement | null
  if (labelCell) labelW.value = labelCell.offsetWidth
  if (plotCell) plotW.value = plotCell.offsetWidth
  tick.value++
}
function xOf(date: string) {
  return (pos(date) / 100) * plotW.value
}
function yOf(id: string) {
  const el = rowEls.get(id)
  return el ? el.offsetTop + el.offsetHeight / 2 : 0
}

const arrows = computed(() => {
  void tick.value
  if (!showDeps.value) return []
  const out: { d: string; critical: boolean }[] = []
  for (const t of rows.value) {
    if (!rowEls.has(t.id)) continue
    for (const dep of t.dependencies ?? []) {
      const pred = tasksById.value[dep.taskId]
      if (!pred || !rowEls.has(dep.taskId)) continue
      const sx = xOf(pred.dueDate)
      const sy = yOf(dep.taskId)
      const ex = xOf(t.startDate)
      const ey = yOf(t.id)
      if (!isFinite(sx) || !isFinite(sy) || !isFinite(ex) || !isFinite(ey)) continue
      const gap = 9
      const midx = Math.max(sx + gap, ex - gap)
      out.push({
        d: `M ${sx} ${sy} H ${midx} V ${ey} H ${ex}`,
        critical: isCritical(t.id) && isCritical(dep.taskId),
      })
    }
  }
  return out
})

const svgHeight = computed(() => {
  void tick.value
  if (!scrollEl.value) return rows.value.length * 46
  return Math.max(rows.value.length * 46, scrollEl.value.scrollHeight)
})

onMounted(() => window.addEventListener('resize', measure))
onBeforeUnmount(() => window.removeEventListener('resize', measure))

const criticalChain = computed(() =>
  cpm.value.order.filter((id) => criticalSet.value.has(id)).map((id) => tasksById.value[id]!).filter(Boolean),
)
</script>

<template>
  <div v-if="loading"><GlassCard><GlassSkeleton :lines="7" /></GlassCard></div>

  <div v-else class="space-y-3">
    <!-- 阶段进度 -->
    <GlassCard title="阶段进度" :subtitle="`共 ${project.phases.length} 个阶段`" padding="lg">
      <template #action>
        <div class="flex flex-wrap items-center gap-3 text-[12px] text-ink-3">
          <span class="inline-flex items-center gap-1.5"><span class="inline-block h-2.5 w-2.5 rounded-full" style="background:linear-gradient(90deg,#30D15855,#30D158)"></span>正常</span>
          <span class="inline-flex items-center gap-1.5"><span class="inline-block h-2.5 w-2.5" style="background:repeating-linear-gradient(45deg,#FF453A88 0 3px,#FF453Acc 3px 6px)"></span>延期</span>
          <span class="inline-flex items-center gap-1.5"><span class="inline-block h-2.5 w-2.5 rotate-45 border border-accent bg-surface-1"></span>里程碑</span>
        </div>
      </template>
      <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div v-for="(ph, i) in project.phases" :key="ph.id" class="rounded-[16px] bg-nv-1 p-4">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span
                class="t-num grid h-6 w-6 place-items-center rounded-full text-[12px] font-medium"
                :style="{
                  background: ph.status === 'done' ? 'var(--badge-ok-bg)' : ph.status === 'doing' ? 'var(--badge-accent-bg)' : 'var(--badge-idle-bg)',
                  color: ph.status === 'done' ? 'var(--badge-ok-fg)' : ph.status === 'doing' ? 'var(--badge-accent-fg)' : 'var(--badge-idle-fg)',
                }"
              >
                {{ i + 1 }}
              </span>
              <span class="text-[13px] font-medium text-ink-1">{{ ph.name }}</span>
            </div>
            <GlassBadge
              :label="ph.status === 'done' ? '已完成' : ph.status === 'doing' ? '进行中' : '未开始'"
              :tone="ph.status === 'done' ? 'ok' : ph.status === 'doing' ? 'accent' : 'idle'"
              size="xs"
            />
          </div>
          <div class="mt-3">
            <GlassProgress
              :value="ph.progress"
              show-value
              size="md"
              :tone="ph.status === 'done' ? 'ok' : ph.status === 'doing' ? 'accent' : 'idle'"
            />
          </div>
          <p class="t-num mt-2 text-[12px] text-ink-4">{{ fmtDate(ph.start, 'MM-DD') }} → {{ fmtDate(ph.end, 'MM-DD') }}</p>
        </div>
      </div>
    </GlassCard>

    <!-- 关键路径摘要 -->
    <GlassCard title="关键路径（CPM）" subtitle="浮动时差为 0 的任务链，决定项目最短总工期" padding="lg">
      <div class="flex flex-wrap items-center gap-3">
        <div class="rounded-[16px] bg-nv-1 px-4 py-3 text-center">
          <div class="t-num text-[20px] font-semibold text-ink-1">{{ cpm.projectFinish }}</div>
          <div class="text-[12px] text-ink-3">总工期（天）</div>
        </div>
        <div class="rounded-[16px] bg-nv-1 px-4 py-3 text-center">
          <div class="t-num text-[20px] font-semibold" :style="{ color: 'var(--critical)' }">
            {{ cpm.criticalIds.length }}
          </div>
          <div class="text-[12px] text-ink-3">关键任务</div>
        </div>
        <div class="rounded-[16px] bg-nv-1 px-4 py-3 text-center">
          <div class="t-num text-[20px] font-semibold text-ink-1">{{ rows.length }}</div>
          <div class="text-[12px] text-ink-3">进行中任务</div>
        </div>
        <div class="min-w-0 flex-1">
          <p class="mb-1 text-[12px] text-ink-3">关键任务链</p>
          <div class="flex flex-wrap items-center gap-1.5">
            <template v-for="(c, i) in criticalChain" :key="c.id">
              <span
                v-if="i < 10"
                class="inline-flex max-w-[160px] items-center gap-1 truncate rounded-full bg-nv-2 px-2.5 py-1 text-[12px] text-ink-2"
              >
                <span class="h-1.5 w-1.5 shrink-0 rounded-full" :style="{ background: 'var(--critical)' }" />
                <span class="truncate">{{ c.name }}</span>
              </span>
              <span v-if="i === 10" class="text-[12px] text-ink-4">… +{{ criticalChain.length - 10 }}</span>
            </template>
            <span v-if="!criticalChain.length" class="text-[12px] text-ink-4">暂无依赖关系</span>
          </div>
        </div>
      </div>
    </GlassCard>

    <!-- 甘特图 -->
    <GlassCard title="施工甘特图" :subtitle="`${rows.length} 条任务 · 按开始时间排序`" padding="lg">
      <div class="mb-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          class="rounded-full border px-3 py-1 text-[12px] transition-colors"
          :class="showDeps ? 'border-accent/60 bg-accent/14 text-accent' : 'border-glass-line bg-nv-2 text-ink-3 hover:text-ink-1'"
          @click="showDeps = !showDeps"
        >
          {{ showDeps ? '隐藏依赖关系' : '显示依赖关系' }}
        </button>
        <span class="flex items-center gap-1.5 text-[12px] text-ink-3">
          <span class="h-2 w-4 rounded-full" :style="{ background: 'var(--critical)' }" />关键路径
        </span>
        <span v-for="s in TASK_STATUS" :key="s.value" class="flex items-center gap-1.5 text-[12px] text-ink-3">
          <span class="h-2 w-4 rounded-full" :style="{ background: s.color }" />{{ s.label }}
        </span>
        <span class="flex items-center gap-1.5 text-[12px] text-ink-3">
          <span class="h-3 w-[2px] bg-risk" />今天
        </span>
      </div>

      <div class="overflow-hidden rounded-[16px] border border-glass-line">
        <!-- 月份刻度 -->
        <div class="flex border-b border-glass-line bg-nv-1">
          <div class="w-[168px] shrink-0 border-r border-glass-line px-3 py-2 text-[12px] text-ink-3 sm:w-[220px]">
            任务
          </div>
          <div class="relative h-8 flex-1">
            <div
              v-for="m in months"
              :key="m.label"
              class="absolute top-0 h-full border-r border-nv-line px-1.5 py-2"
              :style="{ left: m.left + '%', width: m.width + '%' }"
            >
              <span class="t-num text-[12px] text-ink-4">{{ m.label }}</span>
            </div>
          </div>
        </div>

        <!-- 行 -->
        <div ref="scrollEl" class="scroll-thin relative max-h-[460px] overflow-y-auto">
          <!-- 依赖箭头层 -->
          <svg
            v-if="showDeps"
            class="pointer-events-none absolute top-0 z-10"
            :style="{ left: labelW + 'px', width: plotW + 'px', height: svgHeight + 'px' }"
          >
            <defs>
              <marker id="arrow-n" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
                <path d="M0,0 L8,4 L0,8 Z" fill="var(--arrow)" />
              </marker>
              <marker id="arrow-c" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
                <path d="M0,0 L8,4 L0,8 Z" :fill="'var(--critical)'" />
              </marker>
            </defs>
            <path
              v-for="(a, i) in arrows"
              :key="i"
              :d="a.d"
              fill="none"
              :stroke="a.critical ? 'var(--critical)' : 'var(--arrow)'"
              :stroke-width="a.critical ? 1.8 : 1.2"
              :marker-end="a.critical ? 'url(#arrow-c)' : 'url(#arrow-n)'"
              stroke-linecap="round"
              stroke-linejoin="round"
              opacity="0.9"
            />
          </svg>

          <div
            v-for="t in rows"
            :key="t.id"
            :ref="(el) => { if (el) rowEls.set(t.id, el as HTMLElement) }"
            class="flex items-center border-b border-nv-line last:border-0 hover:bg-nv-2"
          >
            <div data-label class="w-[168px] shrink-0 border-r border-glass-line px-3 py-2.5 sm:w-[220px]">
              <p class="truncate text-[12px] text-ink-1" :title="t.name">{{ t.name }}</p>
              <p class="truncate text-[12px] text-ink-4">{{ empName(t.ownerId) }}</p>
            </div>
            <div data-plot class="relative h-11 flex-1">
              <div
                v-for="m in months"
                :key="m.label"
                class="absolute top-0 h-full border-r border-nv-line"
                :style="{ left: m.left + '%', width: m.width + '%' }"
              />
              <div
                v-if="todayLeft !== null"
                class="absolute top-0 h-full w-[1.5px] bg-risk/70"
                :style="{ left: todayLeft + '%', boxShadow: '0 0 8px rgba(255,69,58,0.7)' }"
                :title="'今天 ' + fmtDate(dayjs().format('YYYY-MM-DD'))"
              />
              <div
                v-if="barStyle(t).isMilestone"
                class="absolute top-1/2 z-10 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2 border-accent bg-surface-1 shadow-float"
                :style="{ left: barStyle(t).left }"
                :title="`◆ 里程碑 · ${t.name} · ${t.dueDate}`"
              />
              <div
                v-else
                class="absolute top-1/2 h-5 -translate-y-1/2 overflow-hidden rounded-full"
                :style="{
                  ...barStyle(t),
                  background: `linear-gradient(90deg, ${statusColor(t.status)}55, ${statusColor(t.status)})`,
                  boxShadow: isCritical(t.id)
                    ? `0 0 0 2px var(--critical), 0 3px 10px -3px ${statusColor(t.status)}90`
                    : barStyle(t).isDelayed
                      ? `0 0 0 2px #FF453A, 0 3px 10px -3px ${statusColor(t.status)}90`
                      : `0 3px 10px -3px ${statusColor(t.status)}90`,
                  backgroundImage: barStyle(t).isDelayed
                    ? `repeating-linear-gradient(45deg, ${statusColor(t.status)}88 0 6px, ${statusColor(t.status)}cc 6px 12px)`
                    : undefined,
                }"
                :title="`${t.name} · ${t.startDate} → ${t.dueDate} · ${labelOf(TASK_STATUS, t.status)} ${t.progress}%${isCritical(t.id) ? ' · 关键路径' : ''}${barStyle(t).isDelayed ? ' · 延期' : ''}`"
              >
                <div
                  class="h-full rounded-full bg-white/25 transition-[width] duration-500"
                  :style="{ width: t.progress + '%' }"
                />
                <span
                  class="absolute inset-y-0 left-2 flex items-center text-[12px] font-medium text-white/90"
                  >{{ t.progress }}%</span
                >
              </div>
            </div>
          </div>
          <p v-if="!rows.length" class="py-10 text-center text-[12px] text-ink-4">暂无任务</p>
        </div>
      </div>
    </GlassCard>
  </div>
</template>
