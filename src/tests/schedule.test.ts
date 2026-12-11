import { describe, it, expect } from 'vitest'
import { buildSchedule, detectResourceConflicts, conflictSummary } from '@/services/scheduleService'
import type { Employee, Project, Task } from '@/models'

/**
 * 甘特与资源冲突测试
 *
 * 冲突判定的价值全在"不误报"：两个人各干各的、同一人前后接力、
 * 已完成的任务，都不该跳出来说"打架了"。误报一次，项目经理就不看了。
 */

const TODAY = '2026-12-11'

let seq = 0
function task(over: Partial<Task> = {}): Task {
  seq++
  return {
    id: over.id ?? `t${seq}`,
    projectId: over.projectId ?? 'p1',
    name: over.name ?? `任务${seq}`,
    ownerId: over.ownerId ?? 'e1',
    memberIds: [],
    startDate: over.startDate ?? '2026-12-01',
    dueDate: over.dueDate ?? '2026-12-05',
    status: over.status ?? 'doing',
    progress: over.progress ?? 0,
    priority: over.priority ?? 'medium',
    order: over.order ?? 0,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...over,
  } as Task
}

function project(over: Partial<Project> = {}): Project {
  return {
    id: over.id ?? 'p1',
    name: over.name ?? '项目一',
    code: 'P1',
    customer: '甲方',
    contractor: '我方',
    ownerId: 'e1',
    contactIds: [],
    category: '监控',
    status: over.status ?? 'building',
    progress: over.progress ?? 40,
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    phases: [],
    memberIds: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...over,
  } as Project
}

function employee(id: string, name: string): Employee {
  return { id, name, code: id, department: '施工', position: '工人', phone: '', skill: '', hireDate: '2024-01-01', status: 'active', hourRate: 60, projectIds: [], avatarHue: 200, createdAt: '', updatedAt: '' } as Employee
}

describe('buildSchedule', () => {
  it('窗口按最早开始减 2 天、最晚截止加 5 天推导', () => {
    const m = buildSchedule({
      tasks: [
        task({ id: 'a', startDate: '2026-12-10', dueDate: '2026-12-12' }),
        task({ id: 'b', startDate: '2026-12-01', dueDate: '2026-12-20' }),
      ],
      projects: [project()],
      today: TODAY,
    })
    expect(m.from).toBe('2026-11-29')
    expect(m.to).toBe('2026-12-25')
    expect(m.totalDays).toBe(27)
  })

  it('条的偏移与工期正确，包含首尾', () => {
    const m = buildSchedule({
      tasks: [task({ id: 'a', startDate: '2026-12-03', dueDate: '2026-12-07' })],
      projects: [project()],
      today: TODAY,
      from: '2026-12-01',
      to: '2026-12-31',
    })
    const bar = m.groups[0]!.bars[0]!
    expect(bar.offsetDays).toBe(2)
    expect(bar.spanDays).toBe(5)
    expect(m.days).toHaveLength(31)
  })

  it('截止日早于开始日时自动纠正为正向区间', () => {
    const m = buildSchedule({
      tasks: [task({ id: 'a', startDate: '2026-12-10', dueDate: '2026-12-06' })],
      projects: [project()],
      today: TODAY,
      from: '2026-12-01',
      to: '2026-12-31',
    })
    const bar = m.groups[0]!.bars[0]!
    expect(bar.start).toBe('2026-12-06')
    expect(bar.end).toBe('2026-12-10')
  })

  it('逾期：未完成且截止日早于今天才标红，已完成的不标', () => {
    const m = buildSchedule({
      tasks: [
        task({ id: 'late', dueDate: '2026-12-08', status: 'doing' }),
        task({ id: 'ok', dueDate: '2026-12-08', status: 'done' }),
        task({ id: 'future', dueDate: '2026-12-20', status: 'doing' }),
      ],
      projects: [project()],
      today: TODAY,
    })
    const map = Object.fromEntries(m.groups[0]!.bars.map((b) => [b.id, b]))
    expect(map.late!.overdue).toBe(true)
    expect(map.ok!.overdue).toBe(false)
    expect(map.future!.overdue).toBe(false)
    expect(m.overdueCount).toBe(1)
  })

  it('项目筛选只保留该项目任务', () => {
    const m = buildSchedule({
      tasks: [task({ id: 'a', projectId: 'p1' }), task({ id: 'b', projectId: 'p2' })],
      projects: [project({ id: 'p1' }), project({ id: 'p2', name: '项目二' })],
      projectId: 'p2',
      today: TODAY,
    })
    expect(m.groups).toHaveLength(1)
    expect(m.groups[0]!.projectId).toBe('p2')
    expect(m.barCount).toBe(1)
  })

  it('没有任务时给一个以今天为中心的默认窗口', () => {
    const m = buildSchedule({ tasks: [], projects: [], today: TODAY })
    expect(m.from).toBe('2026-12-04')
    expect(m.to).toBe('2027-01-01')
    expect(m.groups).toHaveLength(0)
  })
})

describe('detectResourceConflicts', () => {
  const people = [employee('e1', '王安全'), employee('e2', '周施工')]
  const projects = [project({ id: 'p1', name: '项目一' }), project({ id: 'p2', name: '项目二' })]

  it('同一人同期两个项目 → 报一段冲突', () => {
    const c = detectResourceConflicts(
      [
        task({ id: 'a', ownerId: 'e1', projectId: 'p1', startDate: '2026-12-10', dueDate: '2026-12-15' }),
        task({ id: 'b', ownerId: 'e1', projectId: 'p2', startDate: '2026-12-12', dueDate: '2026-12-18' }),
      ],
      projects,
      people,
      TODAY,
    )
    expect(c).toHaveLength(1)
    expect(c[0]!.employeeName).toBe('王安全')
    expect(c[0]!.start).toBe('2026-12-12')
    expect(c[0]!.end).toBe('2026-12-15')
    expect(c[0]!.days).toBe(4)
    expect(c[0]!.items.map((i) => i.taskId).sort()).toEqual(['a', 'b'])
  })

  it('两个人各干各的 → 不报', () => {
    const c = detectResourceConflicts(
      [
        task({ id: 'a', ownerId: 'e1', startDate: '2026-12-10', dueDate: '2026-12-15' }),
        task({ id: 'b', ownerId: 'e2', startDate: '2026-12-10', dueDate: '2026-12-15' }),
      ],
      projects,
      people,
      TODAY,
    )
    expect(c).toHaveLength(0)
  })

  it('同一人前后接力不重叠 → 不报', () => {
    const c = detectResourceConflicts(
      [
        task({ id: 'a', ownerId: 'e1', startDate: '2026-12-01', dueDate: '2026-12-05' }),
        task({ id: 'b', ownerId: 'e1', startDate: '2026-12-06', dueDate: '2026-12-10' }),
      ],
      projects,
      people,
      TODAY,
    )
    expect(c).toHaveLength(0)
  })

  it('已完成的任务不再占人力 → 不报', () => {
    const c = detectResourceConflicts(
      [
        task({ id: 'a', ownerId: 'e1', startDate: '2026-12-10', dueDate: '2026-12-15', status: 'done' }),
        task({ id: 'b', ownerId: 'e1', startDate: '2026-12-10', dueDate: '2026-12-15', status: 'doing' }),
      ],
      projects,
      people,
      TODAY,
    )
    expect(c).toHaveLength(0)
  })

  it('长任务里插入两段短期任务 → 报两段，只算真正重叠的日子', () => {
    const c = detectResourceConflicts(
      [
        task({ id: 'a', ownerId: 'e1', startDate: '2026-12-01', dueDate: '2026-12-20' }),
        task({ id: 'b', ownerId: 'e1', startDate: '2026-12-05', dueDate: '2026-12-08' }),
        task({ id: 'c', ownerId: 'e1', startDate: '2026-12-15', dueDate: '2026-12-18' }),
      ],
      projects,
      people,
      TODAY,
    )
    // a 单独存在的日子不算冲突：冲突只在"同一天有 2 人份任务"时成立
    expect(c).toHaveLength(2)
    expect(c.map((x) => [x.start, x.end])).toEqual([
      ['2026-12-05', '2026-12-08'],
      ['2026-12-15', '2026-12-18'],
    ])
    expect(c[0]!.items).toHaveLength(2)
  })

  it('中间断开一天 → 拆成两段', () => {
    const c = detectResourceConflicts(
      [
        task({ id: 'a', ownerId: 'e1', startDate: '2026-12-01', dueDate: '2026-12-10' }),
        task({ id: 'b', ownerId: 'e1', startDate: '2026-12-01', dueDate: '2026-12-03' }),
        task({ id: 'c', ownerId: 'e1', startDate: '2026-12-08', dueDate: '2026-12-10' }),
      ],
      projects,
      people,
      TODAY,
    )
    expect(c).toHaveLength(2)
    expect(c[0]!.start).toBe('2026-12-01')
    expect(c[0]!.end).toBe('2026-12-03')
    expect(c[1]!.start).toBe('2026-12-08')
  })

  it('冲突汇总按人-段统计', () => {
    const c = detectResourceConflicts(
      [
        task({ id: 'a', ownerId: 'e1', startDate: '2026-12-01', dueDate: '2026-12-05' }),
        task({ id: 'b', ownerId: 'e1', startDate: '2026-12-01', dueDate: '2026-12-05' }),
        task({ id: 'c', ownerId: 'e2', startDate: '2026-12-01', dueDate: '2026-12-03' }),
        task({ id: 'd', ownerId: 'e2', startDate: '2026-12-02', dueDate: '2026-12-04' }),
      ],
      projects,
      people,
      TODAY,
    )
    const s = conflictSummary(c)
    expect(s.people).toBe(2)
    expect(s.segments).toBe(2)
    expect(s.days).toBe(5 + 2) // e2 只有 12-02、12-03 两天是真重叠
  })
})