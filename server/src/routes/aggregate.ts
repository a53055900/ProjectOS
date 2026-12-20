/**
 * 聚合接口（架构设计 4.6，需求 DATA-08）
 *
 * 硬约束：聚合必须复用前端 `src/metrics/` 的纯计算逻辑，不在服务端重写。
 * 实现方式是在 tsconfig 中把 `@/database` 指向 `src/bridge/database.ts`
 * （SQLite 版 Dexie shim），`@/utils`、`@/constants`、`@/models` 指向前端源码，
 * 于是前端 metrics 文件一行不改即可在服务端执行。
 *
 * 端点（全部挂在 /api/v1 下）：
 *   GET /aggregates/dashboard
 *   GET /aggregates/reports-center
 *   GET /aggregates/charts
 *   GET /aggregates/monthly
 *   GET /aggregates/todos
 *   GET /aggregates/alerts
 *   GET /aggregates/costs/evm
 * 统一支持 ?projectId=&from=&to= 与 ?dimensions=，返回 { data, meta }。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import { db, runWithDatabase } from '../bridge/database.js'
import { defOf } from '../db/serialize.js'

/* metrics 侧为真实计算逻辑，这里只做薄封装 */
import { projectStats, hoursTrend, workRanking, profitRanking, materialOverview, deviceStats } from '../../../src/metrics/charts.js'
import { collectAlerts } from '../../../src/metrics/alerts.js'
import { computeEvm, computeCompanyEvm } from '../../../src/metrics/evm.js'
import { buildMonthlyReport } from '../../../src/metrics/monthly.js'
import { projectMetrics } from '../../../src/metrics/project.js'
/* 工作台首屏：直接复用前端 service，避免两套算法算出两个数 */
import { dashboardService } from '../../../src/services/dashboardService.js'
import { reportService } from '../../../src/services/reportService.js'
import { projectService } from '../../../src/services/projectService.js'
import type { Entity } from '../db/serialize.js'

type Q = Record<string, string | undefined>

function err(rep: FastifyReply, status: number, code: string, message: string) {
  return rep.status(status).send({ error: { code, message, requestId: randomUUID() } })
}

/** 全库最大 updated_at，前端据此判断缓存新鲜度（架构设计 4.6） */
function sourceVersion(sql: import('better-sqlite3').Database): string {
  let max: string | null = null
  for (const name of ['projects', 'tasks', 'costs', 'reports', 'devices', 'materials']) {
    const d = defOf(name)
    if (!d) continue
    const row = sql.prepare(`SELECT MAX("updatedAt") AS m FROM "${name}" WHERE "deletedAt" IS NULL`).get() as {
      m: string | null
    }
    if (row.m && (!max || row.m > max)) max = row.m
  }
  return max ?? ''
}

function wrap(data: unknown, sql: import('better-sqlite3').Database, extra: Record<string, unknown> = {}) {
  return { data, meta: { computedAt: new Date().toISOString(), sourceVersion: sourceVersion(sql) }, ...extra }
}

/** ?from=&to= 收敛到 YYYY-MM-DD 前缀；缺省不过滤 */
function inRange(value: unknown, from?: string, to?: string): boolean {
  if (!from && !to) return true
  if (value === undefined || value === null || value === '') return false
  const day = String(value).slice(0, 10)
  if (from && day < from) return false
  if (to && day > to) return false
  return true
}

function scoped<T extends Entity>(rows: T[], projectId: string | undefined, from: string | undefined, to: string | undefined): T[] {
  return rows.filter((r) => {
    if (projectId && r.projectId !== projectId) return false
    if (!from && !to) return true
    const anchor = (r.date ?? r.startDate ?? r.createdAt) as string | undefined
    return inRange(anchor, from, to)
  })
}

export async function registerAggregateRoutes(app: FastifyInstance) {
  app.get('/api/v1/aggregates/dashboard', async (req: FastifyRequest<{ Querystring: Q }>, rep) => {
    const sql = req.workspace!.db
    return runWithDatabase(sql, async () => {
    const { projectId, from, to } = req.query
    const projects = scoped((await db.projects.toArray()) as Entity[], projectId, from, to)
    const tasks = scoped((await db.tasks.toArray()) as Entity[], projectId, from, to)
    const risks = scoped((await db.risks.toArray()) as Entity[], projectId, from, to)
    const issues = scoped((await db.issues.toArray()) as Entity[], projectId, from, to)
    const reports = scoped((await db.reports.toArray()) as Entity[], projectId, from, to)

    return wrap({
      projectStats: projectStats(projects as never),
      hoursTrend: hoursTrend(reports as never, 14),
      openTasks: tasks.filter((t) => t.status !== 'done').length,
      overdueTasks: tasks.filter((t) => t.status !== 'done' && String(t.dueDate ?? '') < String(new Date().toISOString().slice(0, 10))).length,
      riskCount: risks.length,
      issueCount: issues.filter((i) => i.status !== 'closed').length,
    }, sql)
    })
  })

  app.get('/api/v1/aggregates/reports-center', async (req: FastifyRequest<{ Querystring: Q }>, rep) => {
    const sql = req.workspace!.db
    return runWithDatabase(sql, async () => {
    const { projectId, from, to } = req.query
    const reports = scoped((await db.reports.toArray()) as Entity[], projectId, from, to)
    const employees = (await db.employees.toArray()) as Entity[]
    const projects = scoped((await db.projects.toArray()) as Entity[], projectId, from, to)
    const costs = scoped((await db.costs.toArray()) as Entity[], projectId, from, to)
    return wrap({
      hoursTrend: hoursTrend(reports as never, 14),
      workRanking: workRanking(employees as never, reports as never, 10),
      profitRanking: profitRanking(projects as never, costs as never),
    }, sql)
    })
  })

  app.get('/api/v1/aggregates/charts', async (req: FastifyRequest<{ Querystring: Q }>, rep) => {
    const sql = req.workspace!.db
    return runWithDatabase(sql, async () => {
    const { projectId, from, to } = req.query
    const projects = scoped((await db.projects.toArray()) as Entity[], projectId, from, to)
    const employees = (await db.employees.toArray()) as Entity[]
    const reports = scoped((await db.reports.toArray()) as Entity[], projectId, from, to)
    const costs = scoped((await db.costs.toArray()) as Entity[], projectId, from, to)
    const materials = (await db.materials.toArray()) as Entity[]
    const devices = scoped((await db.devices.toArray()) as Entity[], projectId, from, to)
    return wrap({
      projectStats: projectStats(projects as never),
      hoursTrend: hoursTrend(reports as never, 14),
      workRanking: workRanking(employees as never, reports as never, 10),
      profitRanking: profitRanking(projects as never, costs as never),
      materialOverview: materialOverview(materials as never),
      deviceStats: deviceStats(devices as never),
    }, sql)
    })
  })

  app.get('/api/v1/aggregates/monthly', async (req: FastifyRequest<{ Querystring: Q }>, rep) => {
    const sql = req.workspace!.db
    return runWithDatabase(sql, async () => {
    const { projectId } = req.query
    const pid = projectId ?? ((await db.projects.toArray()) as Entity[])[0]?.id
    if (!pid) return err(rep, 404, 'NOT_FOUND', '无可用项目')
    const month = (req.query.from as string | undefined)?.slice(0, 7)
    const report = await buildMonthlyReport(String(pid), month)
    return wrap(report, sql)
    })
  })

  app.get('/api/v1/aggregates/todos', async (req: FastifyRequest<{ Querystring: Q }>, rep) => {
    const sql = req.workspace!.db
    return runWithDatabase(sql, async () => {
    // 待办是派生数据（架构设计 1.2 注：Dexie 中无对应表），由服务端聚合产出
    const { projectId } = req.query
    const tasks = scoped((await db.tasks.toArray()) as Entity[], projectId, undefined, undefined)
    const today = new Date().toISOString().slice(0, 10)
    const todos = tasks
      .filter((t) => t.status !== 'done')
      .map((t) => ({
        id: String(t.id),
        kind: 'task' as const,
        title: String(t.name ?? t.id),
        projectId: t.projectId,
        route: `/tasks?projectId=${encodeURIComponent(String(t.projectId ?? ''))}`,
        dueDate: t.dueDate,
        overdue: String(t.dueDate ?? '') < today,
        priority: t.priority,
      }))
    return wrap({ items: todos, total: todos.length }, sql)
    })
  })

  app.get('/api/v1/aggregates/alerts', async (req, rep) => {
    const sql = req.workspace!.db
    return runWithDatabase(sql, async () => {
    const items = await collectAlerts()
    return wrap({ items, total: items.length }, sql)
    })
  })

  app.get('/api/v1/aggregates/costs/evm', async (req: FastifyRequest<{ Querystring: Q }>, rep) => {
    const sql = req.workspace!.db
    return runWithDatabase(sql, async () => {
    const { projectId } = req.query
    if (projectId) return wrap(await computeEvm(String(projectId)), sql)
    return wrap(await computeCompanyEvm(), sql)
    })
  })

  /**
   * 工作台首屏一次取全（r207）
   *
   * 之前首页要前端并发拉 13 张表（全是 limit=1000 全量），数据一多就是几秒。
   * 这里在服务端用同一套 service 算一遍：算法零偏差，首页一个请求就够。
   * 走 runWithDatabase，所以前端 dashboardService 里的逻辑一行没改。
   */
  app.get('/api/v1/aggregates/home', async (req, rep) => {
    const sql = req.workspace!.db
    return runWithDatabase(sql, async () => {
      const [overview, todos, recentReports, projects] = await Promise.all([
        dashboardService.overview(),
        dashboardService.todos(),
        reportService.recent(6),
        projectService.list(),
      ])
      return wrap(
        {
          overview,
          todos,
          recentReports,
          projects: projects.map((p) => ({
            id: p.id,
            name: p.name,
            status: p.status,
            progress: p.progress ?? 0,
            contractAmount: p.contractAmount ?? 0,
            endDate: p.endDate,
          })),
        },
        sql,
      )
    })
  })

  /** 复用 projectMetrics 的项目详情聚合（工作台「项目详情」卡片） */
  app.get('/api/v1/aggregates/project-metrics', async (req: FastifyRequest<{ Querystring: Q }>, rep) => {
    const sql = req.workspace!.db
    return runWithDatabase(sql, async () => {
    const { projectId } = req.query
    if (!projectId) return err(rep, 400, 'BAD_QUERY', '缺少 projectId')
    return wrap(await projectMetrics(String(projectId)), sql)
    })
  })
}

