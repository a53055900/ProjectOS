import dayjs from 'dayjs'
import { db } from '@/database'
import { createRepository } from './base'
import { dispatch } from '@/automation/engine'
import { TODAY } from '@/utils'
import type { DailyReport } from '@/models'
import { cmpText } from '@/utils/sort'

const repo = createRepository<DailyReport>(db.reports, 'rpt')

export const reportService = {
  ...repo,

  /** 保存后触发自动化：人工成本入账 + 成员同步 + 任务启动 + 进度重算 */
  async create(data: Omit<DailyReport, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<DailyReport> {
    const rec = await repo.create(data)
    await dispatch({ type: 'report:saved', reportId: rec.id })
    return rec
  },

  async update(id: string, patch: Partial<DailyReport>): Promise<void> {
    await repo.update(id, patch)
    await dispatch({ type: 'report:saved', reportId: id })
  },

  async remove(id: string): Promise<void> {
    const old = await repo.get(id)
    await repo.remove(id)
    if (old) {
      await dispatch({
        type: 'report:removed',
        reportId: id,
        projectId: old.projectId,
        employeeId: old.employeeId,
      })
    }
  },

  async byProject(projectId: string): Promise<DailyReport[]> {
    const list = await db.reports.where('projectId').equals(projectId).toArray()
    return list.sort((a, b) => cmpText(b.date, a.date))
  },

  async byDate(date = TODAY()): Promise<DailyReport[]> {
    return db.reports.where('date').equals(date).toArray()
  },

  async recent(limit = 8): Promise<DailyReport[]> {
    const all = await db.reports.toArray()
    return all.sort((a, b) => cmpText(b.date, a.date)).slice(0, limit)
  },

  /** 近 N 天每日工时趋势 */
  async hoursTrend(days = 14) {
    const since = dayjs().subtract(days - 1, 'day').format('YYYY-MM-DD')
    const all = await db.reports.toArray()
    const recent = all.filter((r) => r.date >= since)
    const map = new Map<string, number>()
    for (let i = days - 1; i >= 0; i--) {
      map.set(dayjs().subtract(i, 'day').format('YYYY-MM-DD'), 0)
    }
    recent.forEach((r) => map.set(r.date, (map.get(r.date) ?? 0) + r.hours))
    return [...map.entries()].map(([date, hours]) => ({ date, hours }))
  },

  /** 某项目累计工时 / 人工成本 */
  async projectHours(projectId: string) {
    const [reports, emps] = await Promise.all([this.byProject(projectId), db.employees.toArray()])
    const rate = new Map(emps.map((e) => [e.id, e.hourRate]))
    const hours = reports.reduce((a, r) => a + r.hours, 0)
    const cost = reports.reduce((a, r) => a + r.hours * (rate.get(r.employeeId) ?? 0), 0)
    const byEmp = new Map<string, { hours: number; cost: number; count: number }>()
    reports.forEach((r) => {
      const cur = byEmp.get(r.employeeId) ?? { hours: 0, cost: 0, count: 0 }
      cur.hours += r.hours
      cur.cost += r.hours * (rate.get(r.employeeId) ?? 0)
      cur.count += 1
      byEmp.set(r.employeeId, cur)
    })
    return { hours, cost, byEmp }
  },

  /** 今日未提交日报的员工（有在建项目即视为应提交） */
  async missingToday() {
    const today = TODAY()
    const [emps, reports, projects] = await Promise.all([
      db.employees.toArray(),
      db.reports.where('date').equals(today).toArray(),
      db.projects.toArray(),
    ])
    const submitted = new Set(reports.map((r) => r.employeeId))
    const activeProjectIds = new Set(projects.filter((p) => p.status === 'building').map((p) => p.id))
    return emps.filter(
      (e) => e.status === 'active' && !submitted.has(e.id) && e.projectIds.some((p) => activeProjectIds.has(p)),
    )
  },
}
