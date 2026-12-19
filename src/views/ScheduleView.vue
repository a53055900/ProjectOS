<script setup lang="ts">
/**
 * 进度甘特：跨项目排期横道图 + 人力冲突检测
 *
 * 纯 DOM 渲染而非图表库：任务量在百级，DOM 更可控，且截长图、打印、
 * 手机端捏合缩放都不用额外适配；echarts 那 500KB 留给真正的统计图。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import dayjs from 'dayjs'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassSegmented from '@/components/glass/GlassSegmented.vue'
import GlassSelectMenu from '@/components/glass/GlassSelectMenu.vue'
import GlassEmpty from '@/components/glass/GlassEmpty.vue'
import { db } from '@/database'
import { buildSchedule, detectResourceConflicts, conflictSummary } from '@/services/scheduleService'
import type { Employee, Project, Task } from '@/models'
import { AlertTriangle, CalendarClock, ChevronRight, RefreshCw, Users } from '@lucide/vue'

const router = useRouter()

const tasks = ref<Task[]>([])
const projects = ref<Project[]>([])
const employees = ref<Employee[]>([])
const loading = ref(true)
const zoom = ref<'day' | 'week' | 'month'>('day')
const projectFilter = ref('')

const DAY_WIDTH: Record<'day' | 'week' | 'month', number> = { day: 34, week: 16, month: 8 }
const dayWidth = computed(() => DAY_WIDTH[zoom.value])

const ZOOM_OPTS = [
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
]

const today = dayjs().format('YYYY-MM-DD')

const scrollEl = ref<HTMLElement | null>(null)

async function load() {
  loading.value = true
  try {
    const [t, p, e] = await Promise.all([db.tasks.toArray(), db.projects.toArray(), db.employees.toArray()])
    tasks.value = t
    projects.value = p
    employees.value = e
  } finally {
    loading.value = false
  }
  // 窗口跨度可能好几个月，直接从最左显示会让人以为"没画出来"
  await nextTick()
  scrollToFocus('auto')
}

/**
 * 打开时该停在哪：
 * - 今天附近真的有活在排 → 停在今天
 * - 今天的排期是空的（任务都在过去或都在明年）→ 停在最早的未完成任务
 * 否则一打开就是一片空白，用户会以为甘特图画崩了。
 */
const focusOffset = computed(() => {
  const all = model.value.groups.flatMap((g) => g.bars)
  if (!all.length) return todayOffset.value
  const active = all.filter((b) => b.status !== 'done' && b.status !== 'canceled')
  const pool = active.length ? active : all
  const earliest = Math.min(...pool.map((b) => b.offsetDays))
  const latest = Math.max(...pool.map((b) => b.offsetDays + b.spanDays))
  const t = todayOffset.value
  return t >= earliest - 3 && t <= latest + 3 ? t : earliest
})

function scrollToFocus(behavior: 'auto' | 'smooth' = 'smooth') {
  const el = scrollEl.value
  if (!el) return
  const target = Math.max(0, focusOffset.value * dayWidth.value - el.clientWidth * 0.12)
  el.scrollTo({ left: target, behavior })
}

/** 视口变了（手机横竖屏、窗口拉伸）时保持"眼前那一屏"不跳走 */
function onResize() {
  const el = scrollEl.value
  if (!el) return
  const keep = el.scrollLeft
  requestAnimationFrame(() => {
    if (scrollEl.value) scrollEl.value.scrollLeft = keep
  })
}

onMounted(() => {
  void load()
  window.addEventListener('resize', onResize)
})
onBeforeUnmount(() => window.removeEventListener('resize', onResize))

const PROJ_OPTS = computed(() => [{ value: '', label: '全部项目' }, ...projects.value.map((p) => ({ value: p.id, label: p.name }))])

const model = computed(() =>
  buildSchedule({
    tasks: tasks.value,
    projects: projects.value,
    employees: employees.value,
    today,
    projectId: projectFilter.value || undefined,
    dayWidth: dayWidth.value,
  }),
)

const conflicts = computed(() => detectResourceConflicts(tasks.value, projects.value, employees.value, today))
const conflictStat = computed(() => conflictSummary(conflicts.value))

/** 冲突涉及的任务 id 集合，用于在甘特条上打红点 */
const conflictBarIds = computed(() => {
  const s = new Set<string>()
  for (const c of conflicts.value) for (const it of c.items) s.add(it.taskId)
  return s
})

const totalWidth = computed(() => model.value.totalDays * dayWidth.value)
const todayOffset = computed(() => dayjs(today).diff(dayjs(model.value.from), 'day'))
const todayLeft = computed(() => todayOffset.value * dayWidth.value + dayWidth.value / 2)

/** 月份刻度：把连续同月的天合并成一段 */
const months = computed(() => {
  const out: { label: string; left: number; width: number }[] = []
  for (let i = 0; i < model.value.days.length; i++) {
    const day = model.value.days[i]
    if (!day) continue
    const d = dayjs(day.date)
    const label = `${d.month() + 1}月`
    const last = out[out.length - 1]
    if (d.date() === 1 || !last || i === 0) {
      out.push({ label, left: i * dayWidth.value, width: dayWidth.value })
    } else {
      last.width += dayWidth.value
    }
  }
  return out
})

/* 日格数字只在够宽时才显示：周/月缩放里 16px、8px 一格塞 10px 数字必然糊成一片 */
function dayText(d: { date: string; label: string }) {
  if (dayWidth.value >= 20) return d.label
  if (dayWidth.value >= 14) return Number(d.date.slice(8, 10)) % 7 === 1 ? d.label : ''
  return ''
}

function barStyle(b: { offsetDays: number; spanDays: number }) {
  /* 贴边收口：跨出时间轴右界的任务会被容器裁掉半截，这里把条形夹在轴内 */
  const limit = totalWidth.value
  const left = Math.min(b.offsetDays * dayWidth.value, Math.max(limit - 8, 0))
  const width = Math.max(Math.min(b.spanDays * dayWidth.value - 2, limit - left), 6)
  return { left: `${left}px`, width: `${width}px` }
}

/**
 * 晚收工尾巴：任务已完成，但实际完成日比计划结束晚 → 在计划条右端再画一段斜纹。
 * 只看条形长度分不出「按计划收工」和「拖了十天」，这一段就是差别的可视化。
 */
function lateTailStyle(b: { offsetDays: number; spanDays: number; lateDays: number }) {
  const limit = totalWidth.value
  const left = Math.min((b.offsetDays + b.spanDays) * dayWidth.value, Math.max(limit - 4, 0))
  const width = Math.max(Math.min(b.lateDays * dayWidth.value, limit - left), 0)
  if (width <= 0) return { display: 'none' }
  return { left: `${left}px`, width: `${width}px` }
}

function barClass(b: { status: string; overdue: boolean; dueToStart: boolean }) {
  if (b.overdue) return 'is-overdue'
  if (b.status === 'done') return 'is-done'
  if (b.status === 'doing') return 'is-doing'
  if (b.status === 'paused') return 'is-paused'
  if (b.dueToStart) return 'is-late'
  return 'is-todo'
}

const STATUS_TEXT: Record<string, string> = {
  todo: '待开始',
  doing: '进行中',
  paused: '暂停',
  done: '已完成',
  canceled: '已取消',
}

function goProject(id: string) {
  void router.push(`/projects/${id}`)
}
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="进度甘特" subtitle="跨项目排期与人力冲突一目了然">
      <template #actions>
        <GlassButton size="sm" variant="secondary" :loading="loading" @click="load">
          <RefreshCw class="h-3.5 w-3.5" />刷新
        </GlassButton>
      </template>
    </PageHeader>

    <!-- 概览：一行事实条。四张等权卡片会把甘特往下推，而甘特才是这页的主角 -->
    <div class="gantt-facts surface mb-3">
      <div class="gf">
        <span class="gf-label">任务条</span>
        <strong class="gf-num">{{ model.barCount }}</strong>
      </div>
      <div class="gf">
        <span class="gf-label">逾期</span>
        <strong class="gf-num" :class="model.overdueCount ? 'text-risk' : ''">{{ model.overdueCount }}</strong>
      </div>
      <div class="gf">
        <span class="gf-label">人力冲突</span>
        <strong class="gf-num" :class="conflicts.length ? 'text-warn' : ''">{{ conflictStat.people }}</strong>
      </div>
      <div class="gf">
        <span class="gf-label">排期跨度</span>
        <strong class="gf-num">{{ model.totalDays }}<i>天</i></strong>
      </div>
    </div>

    <!-- 筛选 -->
    <div class="mb-3 flex flex-wrap items-center gap-2">
      <GlassSelectMenu
        :model-value="projectFilter"
        label="项目"
        :options="PROJ_OPTS"
        :width="340"
        searchable
        class="min-w-[140px] flex-1 sm:max-w-[260px]"
        @update:model-value="(v) => (projectFilter = v as string)"
      />
      <GlassSegmented v-model="zoom" :options="ZOOM_OPTS" size="sm" />
      <GlassButton size="sm" variant="ghost" title="定位到今天 / 最早未完成任务" @click="scrollToFocus()">
        <CalendarClock class="h-3.5 w-3.5" />定位
      </GlassButton>
      <span class="ml-auto hidden items-center gap-1 text-[12px] text-ink-3 sm:flex">
        <CalendarClock class="h-3.5 w-3.5" />
        {{ model.from }} ~ {{ model.to }}
      </span>
    </div>

    <!-- 甘特主体 -->
    <GlassCard padding="none" class="overflow-hidden">
      <div ref="scrollEl" class="gantt-scroll" :style="{ '--dw': dayWidth + 'px' }">
        <div class="gantt-inner" :style="{ width: `calc(var(--left-w) + ${totalWidth}px)` }">
          <!-- 表头 -->
          <div class="gantt-head">
            <div class="gantt-left gantt-corner">
              <span>项目 / 任务</span>
            </div>
            <div class="gantt-right" :style="{ width: totalWidth + 'px' }">
              <div class="month-row">
                <span
                  v-for="(m, mi) in months"
                  :key="mi"
                  class="month-chip"
                  :style="{ left: m.left + 'px', width: m.width + 'px' }"
                ><i v-if="m.width >= 26" class="month-text">{{ m.label }}</i></span>
              </div>
              <div class="day-row">
                <span
                  v-for="d in model.days"
                  :key="d.date"
                  class="day-cell"
                  :class="{ 'is-weekend': d.weekend, 'is-today': d.today }"
                >{{ dayText(d) }}</span>
              </div>
            </div>
          </div>

          <!-- 行 -->
          <div class="gantt-body">
            <!-- 周末 / 分月底纹：铺一层背景，压在所有行下面 -->
            <div class="bg-layer" :style="{ left: 'var(--left-w)', width: totalWidth + 'px' }">
              <span
                v-for="d in model.days"
                :key="d.date"
                class="bg-cell"
                :class="{ 'is-weekend': d.weekend, 'is-month': d.monthStart }"
              />
              <span v-if="todayOffset >= 0 && todayOffset < model.totalDays" class="today-line" :style="{ left: todayLeft + 'px' }" />
            </div>

            <template v-for="g in model.groups" :key="g.projectId">
              <!-- 项目汇总行 -->
              <div class="gantt-row is-group">
                <div class="gantt-left" @click="goProject(g.projectId)">
                  <span class="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink-1" :title="g.projectName">{{ g.projectName }}</span>
                  <span class="shrink-0 text-[12px] tabular-nums text-ink-3">{{ g.progress }}%</span>
                </div>
                <div class="gantt-right track" :style="{ width: totalWidth + 'px' }">
                  <div class="span-bar" :style="barStyle({ offsetDays: g.offsetDays, spanDays: g.spanDays })">
                    <span class="span-fill" :style="{ width: g.progress + '%' }" />
                  </div>
                </div>
              </div>

              <!-- 任务行 -->
              <div v-for="b in g.bars" :key="b.id" class="gantt-row">
                <div class="gantt-left" :title="`${b.name} · ${b.ownerName}`">
                  <span
                    class="dot"
                    :class="{ 'dot-risk': b.overdue, 'dot-warn': !b.overdue && conflictBarIds.has(b.id) }"
                  />
                  <span class="min-w-0 flex-1 truncate text-[12px] text-ink-1">{{ b.name }}</span>
                  <span class="shrink-0 text-[12px] text-ink-3">{{ b.ownerName }}</span>
                </div>
                <div class="gantt-right track" :style="{ width: totalWidth + 'px' }">
                  <div
                    class="bar"
                    :class="barClass(b)"
                    :style="barStyle(b)"
                    :title="`${b.name}\n${b.ownerName} · ${STATUS_TEXT[b.status] ?? ''}\n${b.start} → ${b.end}（${b.spanDays} 天）${b.actualEnd ? `\n实际完成 ${b.actualEnd}${b.lateDays > 0 ? `（晚 ${b.lateDays} 天）` : ''}` : ''}`"
                    @click="goProject(g.projectId)"
                  >
                    <span v-if="b.milestone" class="milestone" />
                    <span class="bar-fill" :style="{ width: `${b.progress}%` }" />
                    <span v-if="b.spanDays * dayWidth >= 46" class="bar-text">{{ b.progress }}%</span>
                  </div>
                  <!-- 晚收工：实际完成日晚于计划结束，条尾补一段斜纹，长度 = 拖了几天 -->
                  <span
                    v-if="b.lateDays > 0"
                    class="late-tail"
                    :style="lateTailStyle(b)"
                    :title="`实际 ${b.actualEnd} 完成，比计划晚 ${b.lateDays} 天`"
                  />
                </div>
              </div>
            </template>

            <GlassEmpty v-if="!loading && !model.groups.length" text="还没有带日期的任务，去「施工任务」里排一下" />
          </div>
        </div>
      </div>

      <!-- 图例 -->
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-glass-line px-4 py-2 text-[12px] text-ink-3">
        <span class="flex items-center gap-1"><i class="lg lg-doing" />进行中</span>
        <span class="flex items-center gap-1"><i class="lg lg-todo" />待开始</span>
        <span class="flex items-center gap-1"><i class="lg lg-late" />该动工未动</span>
        <span class="flex items-center gap-1"><i class="lg lg-done" />已完成</span>
        <span class="flex items-center gap-1"><i class="lg lg-risk" />逾期</span>
        <span class="flex items-center gap-1"><i class="lg lg-late-tail" />晚收工</span>
        <span class="ml-auto hidden sm:inline">红点 = 人员时间冲突 · 竖线 = 今天 · 斜纹 = 实际晚于计划</span>
      </div>
    </GlassCard>

    <!-- 资源冲突 -->
    <GlassCard
      class="mt-3"
      :glow="conflicts.length ? 'risk' : 'none'"
      title="人力冲突"
      :subtitle="conflicts.length ? `${conflictStat.people} 人 · ${conflictStat.segments} 段 · 合计 ${conflictStat.days} 个重叠工作日` : '当前没有发现同一个人被排到两个项目上'"
    >
      <template v-if="conflicts.length">
        <div
          v-for="c in conflicts"
          :key="c.employeeId + c.start"
          class="conflict-row"
        >
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <Users class="h-3.5 w-3.5 shrink-0 text-warn" />
              <span class="text-[13px] font-semibold text-ink-1">{{ c.employeeName }}</span>
              <GlassBadge :label="`${c.days} 天重叠`" tone="warn" size="xs" />
              <span class="text-[12px] text-ink-3">{{ c.start }} → {{ c.end }}</span>
            </div>
            <div class="flex flex-col gap-0.5 pl-5">
              <button
                v-for="it in c.items"
                :key="it.taskId"
                class="group flex min-w-0 items-center gap-1 text-left text-[12px] text-ink-2 hover:text-accent"
                :title="`${it.projectName} · ${it.taskName}`"
                @click="goProject(it.projectId)"
              >
                <span class="truncate">{{ it.taskName }}</span>
                <span class="shrink-0 text-ink-3">{{ it.start.slice(5) }}~{{ it.end.slice(5) }}</span>
                <ChevronRight class="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            </div>
          </div>
        </div>
      </template>
      <div v-else class="flex items-center gap-2 py-2 text-[12px] text-ink-2">
        <AlertTriangle class="h-4 w-4 text-ok" />
        每个人同一时间只背一个项目，排期没有打架。
      </div>
    </GlassCard>
  </div>
</template>

<style scoped>
.gantt-scroll {
  overflow-x: auto;
  overflow-y: visible;
  -webkit-overflow-scrolling: touch;
  --left-w: 208px;
}
@media (max-width: 640px) {
  .gantt-scroll { --left-w: 132px; }
}
.gantt-inner { min-width: 100%; }

.gantt-head {
  display: flex;
  position: sticky;
  top: 0;
  z-index: 20;
  background: color-mix(in srgb, var(--color-bg-raise, #fff) 88%, transparent);
  backdrop-filter: saturate(180%) blur(12px);
  border-bottom: 1px solid var(--color-glass-line, rgba(0,0,0,0.06));
}
.gantt-left {
  width: var(--left-w);
  flex: 0 0 var(--left-w);
  position: sticky;
  left: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 10px;
  background: color-mix(in srgb, var(--color-bg-raise, #fff) 92%, transparent);
  backdrop-filter: saturate(180%) blur(12px);
  border-right: 1px solid var(--color-glass-line, rgba(0,0,0,0.06));
  overflow: hidden;
}
.gantt-corner { font-size: 11px; color: var(--color-ink-3, #86868b); height: 100%; font-weight: 500; }
.gantt-right { flex: 0 0 auto; position: relative; }

.month-row { position: relative; height: 18px; }
.month-chip {
  position: absolute;
  top: 2px;
  height: 16px;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-ink-3, #86868b);
  overflow: visible;
  white-space: nowrap;
}
.month-text {
  position: sticky;
  left: 4px;
  display: inline-block;
  font-style: normal;
  padding-left: 4px;
  background: color-mix(in srgb, var(--color-bg-raise, #fff) 76%, transparent);
}
.day-row { display: flex; height: 20px; }
.day-cell {
  width: var(--dw);
  flex: 0 0 var(--dw);
  font-size: 12px;
  line-height: 20px;
  text-align: center;
  color: var(--color-ink-3, #86868b);
  border-left: 1px solid transparent;
  font-variant-numeric: tabular-nums;
  overflow: hidden;
}
.day-cell.is-weekend { color: color-mix(in srgb, var(--color-ink-3, #86868b) 70%, transparent); }
.day-cell.is-today { color: var(--color-risk, #e2372d); font-weight: 700; }

.gantt-body { position: relative; }
.bg-layer { position: absolute; top: 0; bottom: 0; display: flex; pointer-events: none; }
.bg-cell {
  width: var(--dw);
  flex: 0 0 var(--dw);
  border-left: 1px solid transparent;
}
.bg-cell.is-weekend { background: rgba(120, 120, 128, 0.055); }
.bg-cell.is-month { border-left-color: rgba(120, 120, 128, 0.16); }
.today-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1.5px;
  background: var(--color-risk, #e2372d);
  opacity: 0.55;
}

.gantt-row {
  display: flex;
  height: 32px;
  align-items: stretch;
  border-top: 1px solid rgba(120, 120, 128, 0.07);
}
.gantt-row:hover { background: rgba(120, 120, 128, 0.045); }
.gantt-row.is-group {
  height: 36px;
  background: rgba(120, 120, 128, 0.06);
  position: relative;
  z-index: 2;
}
.gantt-row.is-group .gantt-left { cursor: pointer; }

.track { display: flex; align-items: center; }

.bar {
  position: absolute;
  height: 16px;
  top: 50%;
  transform: translateY(-50%);
  border-radius: 5px;
  overflow: hidden;
  cursor: pointer;
  display: flex;
  align-items: center;
  transition: filter 0.15s ease, box-shadow 0.15s ease;
}
.bar:hover { filter: brightness(1.06); box-shadow: 0 2px 8px rgba(0, 0, 0, 0.16); }
.bar-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: rgba(255, 255, 255, 0.34);
  pointer-events: none;
}
.bar-text {
  position: relative;
  font-size: 11px;
  font-weight: 700;
  color: #fff;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
  padding-left: 5px;
  white-space: nowrap;
  pointer-events: none;
}
/* 条上要承载 10.5px 白字：底色统一压到能保证 ≥4.5:1，不再用淡色条 */
.bar.is-doing { background: var(--gantt-doing); }
.bar.is-todo { background: var(--gantt-todo); }
.bar.is-late { background: var(--gantt-late); }
.bar.is-done { background: var(--gantt-done); }
.bar.is-paused { background: var(--gantt-paused); }
.bar.is-overdue {
  background: var(--gantt-overdue);
  box-shadow: 0 0 0 1px rgba(255, 69, 58, 0.5);
}
.bar.is-overdue .bar-text { color: #fff; }
.milestone {
  position: absolute;
  right: -2px;
  top: 50%;
  width: 9px;
  height: 9px;
  transform: translateY(-50%) rotate(45deg);
  background: #fff;
  border: 1.5px solid currentColor;
  border-radius: 1px;
  color: rgba(10, 132, 255, 0.9);
}

.span-bar {
  position: absolute;
  height: 10px;
  top: 50%;
  transform: translateY(-50%);
  border-radius: 999px;
  background: rgba(10, 132, 255, 0.14);
  overflow: hidden;
  border: 1px solid rgba(10, 132, 255, 0.2);
}
.span-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: rgba(10, 132, 255, 0.42);
}

.dot { width: 5px; height: 5px; border-radius: 999px; background: var(--color-ink-3, #86868b); flex: 0 0 auto; opacity: 0.5; }
.dot-risk { background: var(--color-risk, #e2372d); opacity: 1; }
.dot-warn { background: var(--color-warn, #e08a00); opacity: 1; }

.lg { width: 12px; height: 7px; border-radius: 3px; display: inline-block; }
.lg-doing { background: rgba(10, 132, 255, 0.85); }
.lg-todo { background: rgba(142, 142, 147, 0.42); }
.lg-late { background: rgba(255, 159, 10, 0.85); }
.lg-done { background: rgba(48, 209, 88, 0.72); }
.lg-risk { background: rgba(255, 69, 58, 0.85); }
.gantt-facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-radius: 16px;
  overflow: hidden;
}
@media (min-width: 720px) {
  .gantt-facts { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
.gf {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 10px 14px;
  border-right: 0.5px solid var(--color-glass-line);
}
.gf:last-child { border-right: 0; }
.gf-label { font-size: 12px; color: var(--color-ink-3); }
.gf-num { font-size: 17px; font-weight: 600; color: var(--color-ink-1); }
.gf-num i { font-style: normal; font-size: 11.5px; font-weight: 400; color: var(--color-ink-3); margin-left: 2px; }

.lg-late-tail {
  background: repeating-linear-gradient(115deg, rgba(255, 69, 58, 0.55) 0 4px, rgba(255, 69, 58, 0.16) 4px 8px);
}

/* 晚收工尾巴：贴着计划条右端，不抢戏但能一眼看出"这条拖了" */
.late-tail {
  position: absolute;
  top: 50%;
  height: 9px;
  transform: translateY(-50%);
  border-radius: 0 3px 3px 0;
  background: repeating-linear-gradient(115deg, rgba(255, 69, 58, 0.55) 0 4px, rgba(255, 69, 58, 0.18) 4px 8px);
  pointer-events: auto;
  z-index: 1;
}

.conflict-row {
  display: flex;
  gap: 8px;
  padding: 10px 0;
  border-top: 1px solid rgba(120, 120, 128, 0.1);
}
.conflict-row:first-of-type { border-top: none; padding-top: 0; }
</style>