import { db } from '@/database'
import { createRepository } from './base'
import type { DailyReport, Employee, Task } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<Employee>(db.employees, 'emp')

export interface EmployeeStats {
  reports: DailyReport[]
  tasks: Task[]
  hours: number
  laborCost: number
  projectIds: string[]
}

export const employeeService = {
  ...repo,

  async byProject(projectId: string): Promise<Employee[]> {
    return db.employees.filter((e) => e.projectIds.includes(projectId)).toArray()
  },

  /** 员工画像：工时 / 成本 / 参与项目 / 任务 */
  async profile(employeeId: string): Promise<EmployeeStats> {
    const [reports, tasks, emp] = await Promise.all([
      db.reports.where('employeeId').equals(employeeId).toArray(),
      db.tasks.toArray(),
      repo.get(employeeId),
    ])
    const myTasks = tasks.filter((t) => t.ownerId === employeeId || t.memberIds.includes(employeeId))
    const hours = reports.reduce((a, r) => a + (r.hours || 0), 0)
    return {
      reports: reports.sort((a, b) => cmpText(b.date, a.date)),
      tasks: myTasks,
      hours,
      laborCost: hours * (emp?.hourRate ?? 0),
      projectIds: [...new Set([...(emp?.projectIds ?? []), ...reports.map((r) => r.projectId)])],
    }
  },

  /** 全员工时排行 */
  async workRanking(limit = 10) {
    const [emps, reports] = await Promise.all([db.employees.toArray(), db.reports.toArray()])
    const map = new Map<string, number>()
    reports.forEach((r) => map.set(r.employeeId, (map.get(r.employeeId) ?? 0) + r.hours))
    return emps
      .map((e) => ({
        id: e.id,
        name: e.name,
        hours: map.get(e.id) ?? 0,
        cost: (map.get(e.id) ?? 0) * e.hourRate,
        department: e.department,
        avatarHue: e.avatarHue,
      }))
      .sort((a, b) => b.hours - a.hours)
      .slice(0, limit)
  },
}
