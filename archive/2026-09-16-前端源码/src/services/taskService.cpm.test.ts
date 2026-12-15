import { describe, it, expect } from 'vitest'
import { computeCriticalPath } from '@/services/taskService'
import type { Task } from '@/models'

/** 构造最小 Task（仅 CPM 需要的字段） */
function make(id: string, start: string, end: string, deps: Task['dependencies'] = []): Task {
  return {
    id,
    projectId: 'p1',
    name: id,
    ownerId: '',
    memberIds: [],
    startDate: start,
    dueDate: end,
    status: 'done',
    progress: 100,
    priority: 'medium',
    order: 0,
    createdAt: '',
    updatedAt: '',
    dependencies: deps,
  } as Task
}

describe('computeCriticalPath', () => {
  it('单条紧前链：除首尾外中间任务也应为关键（回归 FS 逆推修复）', () => {
    const t0 = make('t0', '2026-01-01', '2026-01-02')
    const t1 = make('t1', '2026-01-02', '2026-01-04', [{ taskId: 't0', type: 'FS', lag: 0 }])
    const t2 = make('t2', '2026-01-04', '2026-01-07', [{ taskId: 't1', type: 'FS', lag: 0 }])
    const r = computeCriticalPath([t0, t1, t2])
    expect(r.criticalIds.sort()).toEqual(['t0', 't1', 't2'])
    expect(r.projectFinish).toBe(6)
  })

  it('并行两链：仅较长链为关键，较短链应有浮动', () => {
    const a = make('a', '2026-01-01', '2026-01-06') // 5 天
    const b = make('b', '2026-01-01', '2026-01-03') // 2 天
    const c = make('c', '2026-01-01', '2026-01-02') // 1 天
    const a2 = make('a2', '2026-01-06', '2026-01-11', [{ taskId: 'a', type: 'FS', lag: 0 }]) // 5 天
    const b2 = make('b2', '2026-01-03', '2026-01-05', [{ taskId: 'b', type: 'FS', lag: 0 }]) // 2 天
    const r = computeCriticalPath([a, b, c, a2, b2])
    expect(r.criticalIds.sort()).toEqual(['a', 'a2'])
    expect(r.projectFinish).toBe(10)
  })

  it('滞后（lag）吃掉浮动，整链变为关键（标准 CPM）', () => {
    const x = make('x', '2026-01-01', '2026-01-03') // 2 天
    const y = make('y', '2026-01-03', '2026-01-06', [{ taskId: 'x', type: 'FS', lag: 3 }]) // 3 天，FS+3 滞后
    const r = computeCriticalPath([x, y])
    // x 结束后需等 3 天 y 才开工：lag 占用浮动而非产生浮动 → y 浮动为 0，整链关键
    expect(r.nodes['y'].slack).toBe(0)
    expect(r.criticalIds.sort()).toEqual(['x', 'y'])
    // 项目工期 = x(2) + lag(3) + y(3) = 8
    expect(r.projectFinish).toBe(8)
  })
})
