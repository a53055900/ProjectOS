/**
 * 全局写操作审计（P0）
 *
 * 为什么放在 HTTP 层而不是每个 service 里埋点：
 *   这套系统有 48 张表共用同一套通用资源端点（resources.ts），
 *   在 service 里埋点必然漏，而且每加一个功能就要记得补一次。
 *   挂在 preHandler/onResponse 上一次覆盖所有 /api/v1 写请求，
 *   新加的模块自动被记录，这是 Admin.NET 的做法。
 *
 * 三条硬约束：
 *   1. 审计写失败绝不能让业务失败（一线在工地上，不能因为日志写不进去交不了日报）。
 *   2. 敏感字段（密码 / token / csrf / 密钥）一律脱敏，不落库。
 *   3. 只记「变化的字段」，不整行入库，避免日志表把库撑大。
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import { TABLE_BY_RESOURCE } from '../db/registry.js'

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** 认证相关接口单独处理（登录会另外写一条安全事件），不重复记 */
const SKIP_PATHS = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/logout',
  '/api/v1/auth/session',
  '/api/v1/auth/set-password',
  '/api/v1/auth/change-password',
  '/api/v1/auth/profile',
])

const SECRET_KEY = /pass(word)?|token|csrf|secret|verifier|activation|hash/i
const MAX_VALUE_LEN = 200

type Action = 'create' | 'update' | 'delete'

interface AuditCtx {
  entity: string
  entityId: string
  action: Action
  before: Record<string, unknown> | null
}

declare module 'fastify' {
  interface FastifyRequest {
    auditCtx?: AuditCtx
    auditSummary?: { resources: string[]; count: number }
  }
}

function clip(value: unknown): unknown {
  if (typeof value === 'string' && value.length > MAX_VALUE_LEN) return value.slice(0, MAX_VALUE_LEN) + '…'
  return value
}

/** 去掉空值、脱敏、截断超长文本 */
function redact(input: unknown): Record<string, unknown> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (value === undefined || value === null || value === '') continue
    out[key] = SECRET_KEY.test(key) ? '***' : clip(value)
  }
  return Object.keys(out).length ? out : null
}

/** 只保留发生变化的键，避免整行塞进日志 */
function diff(before: Record<string, unknown> | null, after: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!after) return null
  if (!before) return after
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(after)) {
    const prev = before[key]
    if (JSON.stringify(prev ?? null) !== JSON.stringify(value ?? null)) out[key] = value
  }
  return Object.keys(out).length ? out : null
}

/** 从请求路径解析资源与对象 id */
function parsePath(pathname: string): { resource: string; id: string | null } | null {
  const parts = pathname.split('/').filter(Boolean)
  if (parts[0] !== 'api' || parts[1] !== 'v1') return null
  const resource = parts[2]
  if (!resource) return null
  const id = parts[3] && !['batch', 'restore', 'approve', 'reject'].includes(parts[3]) ? parts[3] : null
  return { resource, id }
}

export function installAuditHook(app: FastifyInstance): void {
  // 抓「改之前」的样子：必须早于业务处理器，晚于工作区/鉴权钩子（需要 workspace + session）
  app.addHook('preHandler', async (request: FastifyRequest) => {
    if (!WRITE_METHODS.has(request.method)) return
    const pathname = request.url.split('?')[0]
    if (SKIP_PATHS.has(pathname)) return

    const body = (request.body ?? {}) as Record<string, unknown>

    // 事务端点：多个操作打包在一个 SQL 事务里，只记一条汇总
    if (pathname === '/api/v1/transaction') {
      const operations = Array.isArray(body.operations) ? body.operations : []
      if (!operations.length) return
      const resources = [...new Set(operations.map((op) => String((op as Record<string, unknown>).resource ?? '')))]
      request.auditCtx = {
        entity: 'transaction',
        entityId: `${operations.length} 项操作`,
        action: 'update',
        before: null,
      }
      request.auditSummary = { resources, count: operations.length }
      return
    }

    const parsed = parsePath(pathname)
    if (!parsed) return
    const def = TABLE_BY_RESOURCE.get(parsed.resource)
    if (!def) return
    // 审计表自身不再产生审计，避免自我循环
    if (def.name === 'auditLogs') return

    const idFromBody = typeof body.id === 'string' ? body.id : null
    const entityId = parsed.id ?? idFromBody ?? ''
    if (!entityId) return

    let before: Record<string, unknown> | null = null
    const db = request.workspace?.db
    if (db) {
      try {
        const row = db.prepare(`SELECT * FROM "${def.name}" WHERE id = ?`).get(entityId) as Record<string, unknown> | undefined
        before = row ?? null
      } catch {
        before = null
      }
    }

    let action: Action
    if (request.method === 'DELETE') action = 'delete'
    else if (request.method === 'POST') action = before ? 'update' : 'create'
    else action = before ? 'update' : 'create'

    request.auditCtx = { entity: def.name, entityId, action, before }
  })

  // 请求结束后落库：此时业务已成功或已失败，都有结论可记
  app.addHook('onResponse', async (request, reply) => {
    const ctx = request.auditCtx
    if (!ctx) return
    const db = request.workspace?.db
    if (!db) return
    try {
      const body = (request.body ?? {}) as Record<string, unknown>
      const after = ctx.action === 'delete' ? null : redact(body)
      const changed = ctx.action === 'delete' ? redact(ctx.before) : diff(redact(ctx.before), after)
      // 什么都没变（例如 PATCH 空 body）就不记账，免得日志里全是噪音
      if (ctx.action !== 'delete' && !changed) return

      const at = new Date().toISOString()
      const failed = reply.statusCode >= 400
      const action = failed ? `${ctx.action}-failed` : ctx.action
      const summary = (request as FastifyRequest & { auditSummary?: unknown }).auditSummary
      db.prepare(
        `INSERT INTO "auditLogs" (id, entity, entityId, action, before, after, operatorId, operatorName, at, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        randomUUID(),
        ctx.entity,
        ctx.entityId,
        action,
        changed ? JSON.stringify(changed) : null,
        summary ? JSON.stringify(summary) : null,
        request.session?.employeeId ?? null,
        request.session?.username ?? null,
        at,
        at,
        at,
      )
    } catch {
      // 审计失败只影响可追溯性，不影响业务结果；不能把用户的保存变成报错
    }
  })
}