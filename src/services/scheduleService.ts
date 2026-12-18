/**
 * 进度调度：甘特图数据装配 + 跨项目资源冲突检测
 *
 * 刻意做成纯函数（不碰 db、不碰 Vue），这样规则能用单测钉住：
 * 工地排期一旦算错，工人就是空跑一趟，代价比多写几个测试高得多。
 */
import dayjs from 'dayjs'
import type { Employee, Project, Task, TaskStatus } from '@/models'

/** 已结束的任务不再占用人力：不算冲突、画在甘特上也用灰条 */
const CLOSED_STATUS: TaskStatus[] = ['done', 'canceled']
const DATE_FMT = 'YYYY-MM-DD'
/** 逐日扫描的防呆上限，避免脏数据把浏览器跑死 */
const MAX_SCAN_DAYS = 400

export interface ScheduleDay {
  date: string
  /** 1=周一 … 7=周日 */
  weekday: number
  weekend: boolean
  today: boolean
  monthStart: boolean
  /** 刻度文字（列宽太窄时为空，避免数字叠在一起看不清） */
  label: string
  showMonth: boolean
}

export interface GanttBar {
  id: string
  name: string
  ownerId: string
  ownerName: string
  start: string
  end: string
  /** 相对窗口起点的天数 */
  offsetDays: number
  /** 工期天数（含首尾） */
  spanDays: number
  progress: number
  status: TaskStatus
  priority: string
  milestone: boolean
  overdue: boolean
  /** 延后开始（start < today）但还没结束 → 用条纹表示"该动工了" */
  dueToStart: boolean
  /** 实际完成日（由进度到 100 自动写入） */
  actualEnd?: string
  /** 实际完成比计划结束晚几天（>0 才画斜纹尾巴）；已完成才有值 */
  lateDays: number
}

export interface GanttGroup {
  projectId: string
  projectName: string
  progress: number
  offsetDays: number
  spanDays: number
  bars: GanttBar[]
  overdueCount: number
  conflictCount: number
}

export interface ScheduleModel {
  from: string
  to: string
  totalDays: number
  days: ScheduleDay[]
  groups: GanttGroup[]
  barCount: number
  overdueCount: number
}

export interface ConflictItem {
  taskId: string
  taskName: string
  projectId: string
  projectName: string
  start: string
  end: string
}

export interface ResourceConflict {
  employeeId: string
  employeeName: string
  /** 冲突区间（含首尾） */
  start: string
  end: string
  days: number
  items: ConflictItem[]
}

export interface BuildScheduleInput {
  tasks: Task[]
  projects: Project[]
  employees?: Employee[]
  today?: string
  /** 显式指定窗口（不传则按任务范围自动推导） */
  from?: string
  to?: string
  projectId?: string
  /** 刻度列宽（px），用于决定刻度文字密集程度 */
  dayWidth?: number
}

function dateOf(v?: string): string {
  if (!v) return ''
  const d = dayjs(v)
  return d.isValid() ? d.format(DATE_FMT) : ''
}

function inclusiveDays(start: string, end: string): number {
  return dayjs(end).diff(dayjs(start), 'day') + 1
}

/** 任务有效区间：缺截止日就按开始日当天算，两个都缺视为无效任务 */
function spanOf(task: Task): { start: string; end: string } | null {
  const s = dateOf(task.startDate)
  const e = dateOf(task.dueDate)
  if (!s && !e) return null
  if (!s) return { start: e, end: e }
  if (!e) return { start: s, end: s }
  return dayjs(e).isBefore(dayjs(s)) ? { start: e, end: s } : { start: s, end: e }
}

/**
 * 装配甘特模型。
 * - 窗口：取全部任务的最早开始 → 最晚截止，前后各留 2 / 5 天，保证条不会贴边
 * - 分组：按项目聚合，项目内按 order 再按开始日排序
 */
export function buildSchedule(input: BuildScheduleInput): ScheduleModel {
  const today = input.today ?? dayjs().format(DATE_FMT)
  const empMap = new Map((input.employees ?? []).map((e) => [e.id, e.name]))
  const projMap = new Map(input.projects.map((p) => [p.id, p]))

  const scoped = input.tasks.filter((t) => !input.projectId || t.projectId === input.projectId)
  const spans = new Map<string, { start: string; end: string }>()
  for (const t of scoped) {
    const s = spanOf(t)
    if (s) spans.set(t.id, s)
  }

  // 窗口推导
  let from = dateOf(input.from)
  let to = dateOf(input.to)
  if (!from || !to) {
    const all = [...spans.values()]
    if (all.length) {
      const minStart = all.reduce((a, b) => (b.start < a ? b.start : a), all[0]!.start)
      const maxEnd = all.reduce((a, b) => (b.end > a ? b.end : a), all[0]!.end)
      from = from || dayjs(minStart).subtract(2, 'day').format(DATE_FMT)
      to = to || dayjs(maxEnd).add(5, 'day').format(DATE_FMT)
    } else {
      from = from || dayjs(today).subtract(7, 'day').format(DATE_FMT)
      to = to || dayjs(today).add(21, 'day').format(DATE_FMT)
    }
  }
  if (dayjs(to).isBefore(dayjs(from))) to = from
  const totalDays = Math.min(inclusiveDays(from, to), 730)
  const dayWidth = input.dayWidth ?? 34
  const labelEvery = dayWidth >= 26 ? 1 : dayWidth >= 16 ? 2 : dayWidth >= 10 ? 5 : 7

  const days: ScheduleDay[] = []
  for (let i = 0; i < totalDays; i++) {
    const d = dayjs(from).add(i, 'day')
    const weekday = d.day() === 0 ? 7 : d.day()
    const date = d.format(DATE_FMT)
    const dayOfMonth = d.date()
    const showMonth = dayOfMonth === 1 || i === 0
    days.push({
      date,
      weekday,
      weekend: weekday >= 6,
      today: date === today,
      monthStart: showMonth,
      // 每 labelEvery 天标一次数字；1 号与窗口首日必标
      label: showMonth || i === 0 || i % labelEvery === 0 ? String(dayOfMonth) : '',
      showMonth,
    })
  }

  // 按项目分组
  const byProject = new Map<string, Task[]>()
  for (const t of scoped) {
    if (!spans.has(t.id)) continue
    const list = byProject.get(t.projectId)
    if (list) list.push(t)
    else byProject.set(t.projectId, [t])
  }

  const groups: GanttGroup[] = []
  let overdueTotal = 0
  let barCount = 0

  for (const [projectId, list] of byProject) {
    const project = projMap.get(projectId)
    list.sort((a, b) => {
      if ((a.order ?? 0) !== (b.order ?? 0)) return (a.order ?? 0) - (b.order ?? 0)
      return (spans.get(a.id)!.start < spans.get(b.id)!.start ? -1 : 1)
    })

    const bars: GanttBar[] = []
    let minStart = ''
    let maxEnd = ''
    let overdue = 0

    for (const t of list) {
      const s = spans.get(t.id)!
      if (!minStart || s.start < minStart) minStart = s.start
      if (!maxEnd || s.end > maxEnd) maxEnd = s.end
      const isOverdue = t.status !== 'done' && t.status !== 'canceled' && dayjs(s.end).isBefore(dayjs(today), 'day')
      if (isOverdue) overdue++
      bars.push({
        id: t.id,
        name: t.name,
        ownerId: t.ownerId,
        ownerName: empMap.get(t.ownerId) ?? '未指派',
        start: s.start,
        end: s.end,
        offsetDays: dayjs(s.start).diff(dayjs(from), 'day'),
        spanDays: inclusiveDays(s.start, s.end),
        progress: Math.max(0, Math.min(100, Math.round(t.progress ?? 0))),
        status: t.status,
        priority: t.priority,
        milestone: Boolean(t.milestone),
        overdue: isOverdue,
        dueToStart: t.status === 'todo' && dayjs(s.start).isBefore(dayjs(today), 'day'),
        actualEnd: t.actualEndDate,
        // 只对「已完成且有实际完成日」算晚收工天数：计划结束到实际结束之间的差值
        lateDays:
          t.actualEndDate && t.status === 'done'
            ? Math.max(0, dayjs(t.actualEndDate).diff(dayjs(s.end), 'day'))
            : 0,
      })
    }

    barCount += bars.length
    overdueTotal += overdue
    groups.push({
      projectId,
      projectName: project?.name ?? '未知项目',
      progress: Math.round(project?.progress ?? average(bars.map((b) => b.progress))),
      offsetDays: dayjs(minStart).diff(dayjs(from), 'day'),
      spanDays: inclusiveDays(minStart, maxEnd),
      bars,
      overdueCount: overdue,
      conflictCount: 0,
    })
  }

  // 项目排序：在建优先、然后按开始时间
  groups.sort((a, b) => {
    const pa = projMap.get(a.projectId)
    const pb = projMap.get(b.projectId)
    const rank = (p?: Project) => (p?.status === 'building' ? 0 : p?.status === 'accepting' ? 1 : 2)
    if (rank(pa) !== rank(pb)) return rank(pa) - rank(pb)
    return a.offsetDays - b.offsetDays
  })

  return { from, to, totalDays, days, groups, barCount, overdueCount: overdueTotal }
}

/**
 * 跨项目资源冲突：同一个人在同一自然日被安排了两条以上未完成任务。
 *
 * 用"按天打点"而不是两两区间比对：三个任务交叉重叠时，两两比对会算出一堆碎片区间，
 * 按天打点能自然合并成一个连续段，出错也更容易解释给工人听。
 */
export function detectResourceConflicts(
  tasks: Task[],
  projects: Project[],
  employees: Employee[] = [],
  today?: string,
): ResourceConflict[] {
  const projMap = new Map(projects.map((p) => [p.id, p]))
  const empMap = new Map(employees.map((e) => [e.id, e.name]))
  const active = tasks.filter((t) => !CLOSED_STATUS.includes(t.status) && t.ownerId)

  const perPerson = new Map<string, Task[]>()
  for (const t of active) {
    const list = perPerson.get(t.ownerId)
    if (list) list.push(t)
    else perPerson.set(t.ownerId, [t])
  }

  const result: ResourceConflict[] = []
  // today 目前不参与判定（口径是"全部未完成任务"）；保留形参便于后续加"只看未来"开关
  void today

  for (const [employeeId, list] of perPerson) {
    if (list.length < 2) continue

    // date -> 当天出现的任务
    const dayMap = new Map<string, Task[]>()
    for (const t of list) {
      const s = spanOf(t)
      if (!s) continue
      const len = inclusiveDays(s.start, s.end)
      if (len <= 0 || len > MAX_SCAN_DAYS) continue
      for (let i = 0; i < len; i++) {
        const key = dayjs(s.start).add(i, 'day').format(DATE_FMT)
        const arr = dayMap.get(key)
        if (arr) arr.push(t)
        else dayMap.set(key, [t])
      }
    }

    const busyDays = [...dayMap.entries()]
      .filter(([, ts]) => ts.length > 1)
      .map(([d]) => d)
      .sort()
    if (!busyDays.length) continue

    // 把连续冲突日合并成段（busyDays 非空已由上面的 length 判断保证）
    let runStart = busyDays[0] as string
    let prev = busyDays[0] as string
    const flush = (end: string) => {
      const ids = new Set<string>()
      for (let d = dayjs(runStart); !d.isAfter(dayjs(end), 'day'); d = d.add(1, 'day')) {
        for (const t of dayMap.get(d.format(DATE_FMT)) ?? []) ids.add(t.id)
      }
      const items: ConflictItem[] = [...ids].map((id) => {
        const t = list.find((x) => x.id === id)!
        const s = spanOf(t)!
        return {
          taskId: t.id,
          taskName: t.name,
          projectId: t.projectId,
          projectName: projMap.get(t.projectId)?.name ?? '未知项目',
          start: s.start,
          end: s.end,
        }
      })
      result.push({
        employeeId,
        employeeName: empMap.get(employeeId) ?? '未命名人员',
        start: runStart,
        end,
        days: inclusiveDays(runStart, end),
        items: items.sort((a, b) => (a.start < b.start ? -1 : 1)),
      })
    }

    for (const d of busyDays.slice(1)) {
      if (dayjs(d).diff(dayjs(prev), 'day') > 1) {
        flush(prev)
        runStart = d
      }
      prev = d
    }
    flush(prev)
  }

  // 冲突天数多的排前面
  return result.sort((a, b) => b.days - a.days || (a.start < b.start ? -1 : 1))
}

function average(nums: number[]): number {
  if (!nums.length) return 0
  return nums.reduce((a, b) => a + b, 0) / nums.length
}

/** 冲突总数：按"人-段"计，用于看板角标 */
export function conflictSummary(list: ResourceConflict[]): { people: number; segments: number; days: number } {
  const people = new Set(list.map((c) => c.employeeId)).size
  const days = list.reduce((a, c) => a + c.days, 0)
  return { people, segments: list.length, days }
}