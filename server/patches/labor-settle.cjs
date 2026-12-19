'use strict'
/**
 * 补丁：分包结算的超付拦截与作废冲正（95+ 方案 08 / C3 G5）
 *
 * 两条规矩，都必须在写库之前生效：
 *  1. 付款不得超过「应付 − 已付」剩余额。两个人同时各付 70、欠 100 时，
 *     第二笔在服务端被拦下，前端另给一个明确额度，而不是两边都入账。
 *  2. 已记账流水只能作废、不能悄悄删掉。作废 = 标 voidedAt/voidedBy/voidReason，
 *     同事务冲销这笔付款带出的人工成本，并写一条审计；原单永远留着可查。
 *
 * 应付口径与前端 laborService.computeProjectDetail 保持一致：
 *   进度确认累加 → 「结算确认」取最后一条作为累计终价（覆盖此前进度）→ 终价之后的进度确认算增补 → 扣款单列。
 * 金额一律按分计算，避免 0.1 + 0.2 这类浮点误差把可用额度算错。
 */
const RESOURCE = '/api/v1/labor-entries'

const cents = (n) => Math.round((Number(n) || 0) * 100)
const yuan = (c) => Math.round(c) / 100

/** 一个（分包商 × 项目）的应付，单位：分 */
function payableCents(rows) {
  const settleIndexes = []
  rows.forEach((r, i) => {
    if (r.type === '结算确认') settleIndexes.push(i)
  })
  const lastSettle = settleIndexes.length ? settleIndexes[settleIndexes.length - 1] : -1
  let confirmed = 0
  let afterSettle = 0
  let deduct = 0
  rows.forEach((r, i) => {
    const amount = cents(r.amount)
    if (r.type === '结算确认' && i === lastSettle) confirmed = amount
    else if (r.type === '进度确认') {
      if (lastSettle >= 0 && i > lastSettle) afterSettle += amount
      else if (lastSettle >= 0) { /* 终价之前的进度已被覆盖，不计 */ }
      else confirmed += amount
    } else if (r.type === '扣款') deduct += amount
  })
  return Math.max(0, confirmed + afterSettle - deduct)
}

function loadRows(db, subcontractorId) {
  return db
    .prepare(
      `SELECT id, type, amount, "projectId" FROM "laborEntries"
       WHERE "subcontractorId"=? AND COALESCE("voidedAt",'')='' AND COALESCE("deletedAt",'')=''`,
    )
    .all(String(subcontractorId))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
}

function paidCents(rows, excludeId) {
  return rows
    .filter((r) => r.type === '付款' && r.id !== excludeId)
    .reduce((a, r) => a + cents(r.amount), 0)
}

function fail(reply, code, message, extra) {
  return reply.code(409).send({
    error: { code, message, requestId: String(reply.request && reply.request.id ? reply.request.id : ''), ...(extra || {}) },
  })
}

const rejectNow = require('./reject-now.cjs')

module.exports = async function laborSettle(app) {
  /* ---------------- 1. 超付拦截 ---------------- */
  app.addHook('preHandler', async (request, reply) => {
    const method = request.method
    if (method !== 'POST' && method !== 'PATCH' && method !== 'PUT') return
    const pathname = String(request.url || '').split('?')[0]
    if (!pathname.startsWith(RESOURCE)) return
    // 只拦单条写：批量由 /batch 另行逐条校验（前端整批提交时同样走这里）
    if (!/^\/api\/v1\/labor-entries(\/[^/]+)?$/.test(pathname)) return
    const db = request.workspace && request.workspace.db
    if (!db) return
    const body = (request.body || {})
    const tail = pathname.split('/')[4] || ''
    const id = tail && !['batch'].includes(tail) ? tail : ''

    try {
      const incoming = []
      if (Array.isArray(body.operations)) {
        for (const op of body.operations) {
          const entity = (op && (op.entity || op.data || op.value)) || {}
          if (entity.type === '付款' || entity.amount != null) incoming.push({ entity, id: (op && (op.id || entity.id)) || '' })
        }
      } else {
        incoming.push({ entity: body, id })
      }

      for (const item of incoming) {
        let entity = item.entity
        // PATCH 只改部分字段：和库里的原值合并后再判断动作类型与金额
        if (item.id) {
          const existing = db.prepare('SELECT * FROM "laborEntries" WHERE id=?').get(item.id) || {}
          entity = { ...existing, ...entity }
        }
        if (entity.type !== '付款') continue
        const amount = cents(entity.amount)
        if (amount <= 0) continue
        const subId = entity.subcontractorId
        if (!subId) continue
        const rows = loadRows(db, subId)
        const sameProject = rows.filter((r) => (r.projectId || '') === (entity.projectId || ''))
        const payable = payableCents(sameProject)
        const paid = paidCents(sameProject, item.id)
        const remain = payable - paid
        if (amount > remain) {
          // 拒绝必须立即中止：否则超付请求仍会被 handler 写进库（r188 修复）
          return rejectNow(
            reply,
            409,
            'LABOR_OVERPAY',
            `这笔付款超出剩余应付款：应付 ¥${yuan(payable)}，已付 ¥${yuan(paid)}，可用额度 ¥${yuan(Math.max(0, remain))}`,
            { payable: yuan(payable), paid: yuan(paid), available: yuan(Math.max(0, remain)) },
          )
        }
      }
    } catch (error) {
      // 表结构异常时不要误杀业务，交给原路由处理
      request.log?.warn?.({ err: String(error && error.message) }, 'labor overpay check skipped')
    }
  })

  /* ---------------- 2. 作废（保留原单 + 冲销成本 + 审计） ---------------- */
  app.post('/api/v1/labor-entries/:id/void', async (request, reply) => {
    const db = request.workspace && request.workspace.db
    if (!db) return reply.code(400).send({ error: { code: 'WORKSPACE_REQUIRED', message: '缺少工作区', requestId: request.id } })
    const id = request.params.id
    const body = request.body || {}
    const reason = String(body.reason || '').trim()
    if (!reason) {
      return reply.code(400).send({ error: { code: 'VOID_REASON_REQUIRED', message: '作废必须填写原因，方便日后对账', requestId: request.id } })
    }
    const row = db.prepare('SELECT * FROM "laborEntries" WHERE id=?').get(id)
    if (!row) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: '这笔流水不存在', requestId: request.id } })
    if (row.voidedAt) return { data: { id, voidedAt: row.voidedAt, alreadyVoided: true } }

    const now = new Date().toISOString()
    const operator = String(body.operator || (request.session && request.session.username) || '管理员')
    let costReverted = 0
    try {
      db.transaction(() => {
        db.prepare('UPDATE "laborEntries" SET "voidedAt"=?, "voidedBy"=?, "voidReason"=?, "updatedAt"=? WHERE id=?').run(now, operator, reason, now, id)
        if (row.type === '付款') {
          const r = db
            .prepare(`UPDATE costs SET "deletedAt"=?, "updatedAt"=? WHERE "sourceType"='laborEntry' AND "sourceId"=? AND COALESCE("deletedAt",'')=''`)
            .run(now, now, id)
          costReverted = r.changes
        }
        // 审计：作废是资金动作，必须留痕（谁、什么时候、为什么、原金额）
        // 写在同一个事务里 —— 成本冲销成功但审计丢了，等于这笔作废无法解释
        const auditId = `audit_void_labor_${id}_${Date.now()}`
        db.prepare(
          `INSERT INTO "auditLogs" (id, entity, "entityId", action, before, after, "operatorId", "operatorName", at)
           VALUES (?,?,?,?,?,?,?,?,?)`,
        ).run(
          auditId,
          'laborEntries',
          id,
          'void',
          JSON.stringify({ type: row.type, amount: yuan(cents(row.amount)), projectId: row.projectId || null, voidedAt: null }),
          JSON.stringify({ type: row.type, amount: yuan(cents(row.amount)), projectId: row.projectId || null, voidedAt: now, voidReason: reason }),
          (request.session && request.session.employeeId) || '',
          operator,
          now,
        )
      })()
    } catch (error) {
      return reply.code(500).send({ error: { code: 'VOID_FAILED', message: `作废失败，数据未改动：${error.message}`, requestId: request.id } })
    }
    return { data: { id, voidedAt: now, voidedBy: operator, costReverted } }
  })
}