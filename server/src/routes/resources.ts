/**
 * 通用资源端点（架构设计 4.2）
 *
 * 33 张表共用同一套模板，由表注册表驱动生成：
 *   GET    /api/v1/:resource          列表（游标分页 / 过滤 / 排序）
 *   POST   /api/v1/:resource          创建
 *   GET    /api/v1/:resource/:id      单条
 *   PATCH  /api/v1/:resource/:id      局部更新（支持 If-Match 乐观锁）
 *   DELETE /api/v1/:resource/:id      软删除（置 deletedAt）
 *   POST   /api/v1/:resource/batch    批量 upsert（≤2000，逐条失败不中断整批）
 *
 * 响应形态：单资源直接返回实体，列表返回 { items, nextCursor, total? }
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import { TABLE_BY_RESOURCE, TABLE_BY_NAME, SYSTEM_TABLES } from '../db/registry.js'
import { entityToRow, rowToEntity, multivalueEntity, multivalueRows, type Entity, type Row } from '../db/serialize.js'

const MAX_BATCH = 2000

type Query = Record<string, string | undefined>

function err(rep: FastifyReply, status: number, code: string, message: string, details?: unknown) {
  return rep.status(status).send({ error: { code, message, details, requestId: randomUUID() } })
}

/** 游标：base64(updatedAt + '|' + id) */
function encodeCursor(updatedAt: string, id: string): string {
  return Buffer.from(`${updatedAt}|${id}`, 'utf8').toString('base64url')
}
function decodeCursor(cursor: string): { updatedAt: string; id: string } | null {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8')
    const idx = raw.lastIndexOf('|')
    if (idx < 0) return null
    return { updatedAt: raw.slice(0, idx), id: raw.slice(idx + 1) }
  } catch {
    return null
  }
}

function sortableFields(resource: string): Set<string> {
  const def = TABLE_BY_RESOURCE.get(resource)
  if (!def) return new Set()
  return new Set(['id', 'createdAt', 'updatedAt', ...def.cols.map((c) => c.name)])
}

/** 只接受注册表中声明的字段作为过滤键，防止任意字符串全表扫描 */
function filterableFields(resource: string): Set<string> {
  const def = TABLE_BY_RESOURCE.get(resource)
  if (!def) return new Set()
  const idxFields = new Set<string>(['id', 'createdAt', 'updatedAt'])
  for (const idx of def.indexes ?? []) for (const f of idx) idxFields.add(f)
  for (const c of def.cols) idxFields.add(c.name)
  return idxFields
}

/* ============================================================
   入参校验（P1）：类型、长度、数值范围、引用存在性
   目标不是做「全字段 schema」，而是把会污染数据的输入挡在库外：
   - 20 位数字当名字存成 1.2345678901234567e19（精度丢失）
   - -500 的金额、4000 字的名称
   - 引用不存在的项目 id，产生孤儿行
   ============================================================ */

/** 引用关系：资源 → 字段 → 目标表。只列「父子必须存在」的强引用 */
const REFERENCE_MAP: Record<string, Record<string, string>> = {
  contracts: { projectId: 'projects' },
  payments: { contractId: 'contracts', projectId: 'projects' },
  tasks: { projectId: 'projects', ownerId: 'employees' },
  bomItems: { projectId: 'projects' },
  reports: { projectId: 'projects', employeeId: 'employees' },
  workQty: { projectId: 'projects', reportId: 'reports' },
  workRecords: { projectId: 'projects' },
  devices: { projectId: 'projects' },
  tickets: { projectId: 'projects', deviceId: 'devices' },
  costs: { projectId: 'projects' },
  orders: { projectId: 'projects' },
  settlements: { projectId: 'projects' },
  subcontractors: { projectId: 'projects' },
  laborEntries: { projectId: 'projects', subcontractorId: 'subcontractors' },
  photos: { projectId: 'projects' },
}

const MONEY_RE = /(amount|price|cost|budget|fee|paid|received|submitted|approved)/i
const NAME_RE = /^(name|title|code|customerName|supplierName|contractor)$/i
const LONG_RE = /^(content|description|remark|problems|planTomorrow|conclusion|address)$/i

function textLimit(field: string): number {
  if (NAME_RE.test(field)) return 200
  if (LONG_RE.test(field)) return 20000
  return 5000
}

/**
 * 归一 + 校验。返回 { entity } 或 { error }。
 * 只处理请求里出现的字段，未出现的保持不动（PATCH 语义）。
 */
function normalizeEntity(def: { cols: { name: string; type: string }[] }, raw: Entity): { entity: Entity } | { error: { code: string; message: string } } {
  const out: Entity = {}
  const byName = new Map(def.cols.map((c) => [c.name, c]))
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue
    const col = byName.get(k)
    // 未声明字段不落库（宁可丢弃，也不要写入来路不明的列）
    if (!col) continue
    if (col.type === 'real' || col.type === 'int') {
      if (v === null || v === '') { out[k] = null; continue }
      const num = typeof v === 'number' ? v : Number(v)
      if (!Number.isFinite(num)) return { error: { code: 'VALUE_NOT_NUMBER', message: `字段 ${k} 必须是数字` } }
      if (Math.abs(num) > 1e12) return { error: { code: 'VALUE_OUT_OF_RANGE', message: `字段 ${k} 超出可表示范围` } }
      if (MONEY_RE.test(k) && num < 0) return { error: { code: 'VALUE_OUT_OF_RANGE', message: `字段 ${k} 不能为负数` } }
      out[k] = col.type === 'int' ? Math.round(num) : num
    } else if (col.type === 'bool') {
      out[k] = v === true || v === 1 || v === '1' ? 1 : 0
    } else if (col.type === 'json') {
      out[k] = v
    } else {
      const s = typeof v === 'string' ? v : String(v)
      const limit = textLimit(k)
      if (s.length > limit) {
        return { error: { code: 'VALUE_TOO_LONG', message: `字段 ${k} 超过 ${limit} 字上限（当前 ${s.length}）` } }
      }
      out[k] = s
    }
  }
  // 时间戳不是表列，但迁移/导入需要原样保留客户端给的值（无损往返）
  for (const k of ['createdAt', 'updatedAt']) {
    const v = raw[k]
    if (typeof v === 'string' && v.length <= 40) out[k] = v
  }
  return { entity: out }
}

/** 引用校验：值非空时必须指向一条未删除的父记录 */
function validateReferences(
  db: import('better-sqlite3').Database,
  resource: string,
  entity: Entity,
): { code: string; message: string; status: number } | null {
  const map = REFERENCE_MAP[resource]
  if (!map) return null
  for (const [field, table] of Object.entries(map)) {
    if (!(field in entity)) continue
    const value = entity[field]
    if (value === null || value === '') continue
    // 只校验「记录存在」：父记录被软删后，历史明细仍需能编辑/关闭，
    // 但指向一个根本不存在的 id 一律拒绝（那是孤儿数据的来源）
    const hit = db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(String(value))
    if (!hit) return { code: 'REFERENCE_INVALID', message: `字段 ${field} 指向的${table}记录不存在`, status: 400 }
  }
  return null
}

function quoted(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

/** 幂等键回放（架构设计 4.1）：24 小时内同键同响应 */
function lookupIdempotent(db: import('better-sqlite3').Database, key: string | undefined, method: string, p: string) {
  if (!key) return null
  const row = db
    .prepare('SELECT status, body FROM _idempotency WHERE key = ? AND method = ? AND path = ?')
    .get(key, method, p) as { status: number; body: string } | undefined
  if (!row) return null
  return { status: row.status, body: JSON.parse(row.body) as unknown }
}
function saveIdempotent(db: import('better-sqlite3').Database, key: string | undefined, method: string, p: string, status: number, body: unknown) {
  if (!key) return
  db.prepare(
    'INSERT OR REPLACE INTO _idempotency (key, method, path, status, body, createdAt) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(key, method, p, status, JSON.stringify(body), new Date().toISOString())
}

// 交接单保留来源。普通编辑、删除、批量导入都不能覆盖已审批或已复验的凭证。
function locked(db:import('better-sqlite3').Database,table:string,id:string,patch?:Entity){
 if(!['changes','acceptances','settlements','tickets','bomItems','workQty','orders','orderItems'].includes(table))return false
 const cur=db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id||'') as Row|undefined
 if(table==='changes')return !!(cur?.bomItemId||patch?.bomItemId||cur?.status==='approved')
 if(table==='tickets')return !!(cur?.serviceLog||['done','closed'].includes(String(cur?.status))||patch?.serviceLog||['done','closed'].includes(String(patch?.status)))
 if(table==='acceptances'||table==='settlements')return !!(cur?.bomItemId||patch?.bomItemId||cur?.acceptanceId||patch?.acceptanceId)
 if(table==='bomItems'&&cur&&(!patch||['projectId','planQty','unit','materialId','deletedAt'].some(k=>k in patch&&(patch[k]??'')!==(cur[k]??''))))return !!db.prepare('SELECT id FROM changes WHERE bomItemId=? AND deletedAt IS NULL UNION SELECT id FROM acceptances WHERE bomItemId=? AND deletedAt IS NULL UNION SELECT id FROM orderItems WHERE bomItemId=? AND deletedAt IS NULL').get(id,id,id)
 if(table==='orders'&&(cur?.pointSource || patch?.pointSource))return true
 if(table==='orderItems'&&[cur?.orderId,patch?.orderId].some(k=>k&&db.prepare('SELECT id FROM orders WHERE id=? AND pointSource IS NOT NULL').get(k)))return true
 if(table==='orders'&&cur&&db.prepare('SELECT id FROM orderItems WHERE orderId=? AND bomItemId IS NOT NULL AND receivedQty>0 AND deletedAt IS NULL').get(id))return !patch||['status','projectId','amount'].some(k=>k in patch&&patch[k]!==cur[k])
 if(table==='orderItems' && cur?.bomItemId && (Number(cur.receivedQty)>0 || (patch && Number(patch.receivedQty)>0)))return true
 if(table==='workQty' && [cur?.bomItemId,patch?.bomItemId].some(b=>b&&db.prepare('SELECT l.id FROM orderItems l JOIN orders o ON o.id=l.orderId WHERE l.bomItemId=? AND l.deletedAt IS NULL AND o.deletedAt IS NULL AND o.pointSource IS NOT NULL AND o.status!=?').get(b,'canceled')))return true
 if(table==='orderItems'||table==='workQty')return [cur?.bomItemId,patch?.bomItemId].some(b=>b&&db.prepare('SELECT id FROM acceptances WHERE bomItemId=? AND deletedAt IS NULL').get(b))
 return false
}
function validateBusinessRules(db: import('better-sqlite3').Database, resource: string, entity: Entity, currentId?: string): { code: string; message: string; status: number } | null {
  // 归档只读由 patches/business.cjs 负责（错误码 PROJECT_ARCHIVED_READONLY，
  // 且只放行「把 status 改出 archived」这一种恢复动作），此处不再重复实现。
  /**
   * 分包用工：超付拦截（P1）。
   *
   * 凭证强制由 patches/pay-proof.cjs 负责（含批量逐条校验）；这里只补它没有的
   * 一条：应付余额用服务端实时聚合重算，不采信前端传来的 due——与库存的
   * available() 同一个思路。前端挡不住的直接调接口，会在这里被拦。 */
  if (resource === 'laborEntries') {
    const subcontractorId = String(entity.subcontractorId ?? '')
    const sub = db.prepare('SELECT id FROM subcontractors WHERE id = ? AND deletedAt IS NULL').get(subcontractorId)
    if (!sub) return { code: 'REFERENCE_INVALID', message: '分包商不存在', status: 400 }
    const amount = Number(entity.amount ?? 0)
    if (!Number.isFinite(amount) || amount <= 0) return { code: 'VALIDATION_FAILED', message: '金额要大于 0', status: 400 }
    const type = String(entity.type ?? '')
    // 类型为空时放行（通用模板 / 历史数据），有值时必须是认识的四种
    if (type && !['进度确认', '结算确认', '扣款', '付款'].includes(type)) {
      return { code: 'VALIDATION_FAILED', message: '流水类型不认识', status: 400 }
    }
    if (type === '付款') {
      const rows = db
        .prepare('SELECT type, amount FROM laborEntries WHERE subcontractorId = ? AND deletedAt IS NULL AND id != ?')
        .all(subcontractorId, currentId ?? '') as Array<{ type: string; amount: number }>
      let payable = 0
      let paid = 0
      for (const r of rows) {
        const a = Number(r.amount) || 0
        if (r.type === '进度确认' || r.type === '结算确认') payable += a
        else if (r.type === '扣款') payable -= a
        else if (r.type === '付款') paid += a
      }
      const due = Math.round((payable - paid) * 100) / 100
      if (amount > due + 0.005) {
        return {
          code: 'OVERPAY',
          message: `超付：当前应付 ¥${due.toFixed(2)}，本次付款 ¥${amount.toFixed(2)}`,
          status: 409,
        }
      }
    }
  }
  if (resource === 'employees') {
    if (!String(entity.name ?? '').trim()) return { code: 'VALIDATION_FAILED', message: '员工姓名不能为空', status: 400 }
    const code = String(entity.code ?? '').trim()
    if (code) {
      const duplicate = db.prepare('SELECT id FROM employees WHERE code = ? AND deletedAt IS NULL AND id != ?').get(code, currentId ?? '')
      if (duplicate) return { code: 'DUPLICATE_CODE', message: '员工工号已存在', status: 409 }
    }
  }
  if (resource === 'projects' && String(entity.status ?? '') === 'archived') {
    // 归档前必须把项目仓清空：货还挂在现场就归档，这套进销存账永远平不了
    const wh = 'PROJ:' + String(entity.id)
    const left = db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN "toWhere" = ? THEN quantity ELSE 0 END), 0)
              - COALESCE(SUM(CASE WHEN "fromWhere" = ? THEN quantity ELSE 0 END), 0) AS left
           FROM stockTx WHERE projectId = ? AND "deletedAt" IS NULL`,
      )
      .get(wh, wh, String(entity.id)) as { left: number }
    if (Number(left?.left ?? 0) > 0.0001) {
      return {
        code: 'PROJECT_STOCK_NOT_SETTLED',
        message: `项目仓还有约 ${Number(left.left)} 的余料没清算，请先在项目仓退库或报损，再归档`,
        status: 409,
      }
    }
  }
  if (resource === 'reports') {
    const projectId = String(entity.projectId ?? '')
    if (!projectId || !db.prepare('SELECT id FROM projects WHERE id = ? AND deletedAt IS NULL').get(projectId)) return { code: 'REFERENCE_INVALID', message: '日报关联项目不存在', status: 400 }
    const employeeId = String(entity.employeeId ?? '')
    if (employeeId && !db.prepare('SELECT id FROM employees WHERE id = ? AND deletedAt IS NULL').get(employeeId)) return { code: 'REFERENCE_INVALID', message: '日报填报员工不存在', status: 400 }
  }
  return null
}

function employeeDeletionRule(db: import('better-sqlite3').Database, resource: string, id: string): { code: string; message: string; status: number } | null {
  if (resource !== 'employees') return null
  const reportRef = db.prepare('SELECT COUNT(*) AS c FROM reports WHERE employeeId = ? AND deletedAt IS NULL').get(id) as { c: number }
  const taskRef = db.prepare('SELECT COUNT(*) AS c FROM tasks WHERE ownerId = ? AND deletedAt IS NULL').get(id) as { c: number }
  if (Number(reportRef.c) + Number(taskRef.c) > 0) return { code: 'EMPLOYEE_IN_USE', message: '员工已关联日报或任务，请先停用员工或解除关联', status: 409 }
  return null
}

function upsertMultivalue(db: import('better-sqlite3').Database, table: string, entity: Entity) {
  const kind = multivalueEntity(table)
  if (!kind) return
  const rows = multivalueRows(table, entity)
  const del = db.prepare(`DELETE FROM ${kind}_project WHERE ${kind}_id = ?`)
  const ins = db.prepare(`INSERT OR IGNORE INTO ${kind}_project (${kind}_id, project_id) VALUES (?, ?)`)
  const run = db.transaction(() => {
    del.run(String(entity.id))
    for (const r of rows) ins.run(r.entityId, r.projectId)
  })
  run()
}

export async function registerResourceRoutes(app: FastifyInstance) {
  app.post('/api/v1/transaction', async (req: FastifyRequest<{ Body: { operations?: Array<{ resource: string; action: 'create' | 'update' | 'delete'; id?: string; entity?: Entity }> } }>, rep) => {
    const operations = req.body?.operations
    if (!Array.isArray(operations) || operations.length === 0 || operations.length > MAX_BATCH) return err(rep, 400, 'VALIDATION_FAILED', 'operations 数量不合法')
    const db = req.workspace!.db
    try {
      const results = db.transaction(() => operations.map((op) => {
        const def = TABLE_BY_RESOURCE.get(op.resource)
        if (!def) throw new Error('未知资源 ' + op.resource)
        if(locked(db,def.name,String(op.id||op.entity?.id||''),op.action==='delete'?undefined:op.entity)) throw new Error('请在对应交接流程中处理')
        if (op.action === 'delete') {
          if (!op.id) throw new Error('删除操作缺少 id')
          const now = new Date().toISOString()
          const changed = db.prepare('UPDATE "' + def.name + '" SET "deletedAt" = ?, "updatedAt" = ? WHERE id = ? AND "deletedAt" IS NULL').run(now, now, op.id)
          if (!changed.changes) throw new Error('记录不存在')
          return { id: op.id, deletedAt: now }
        }
        const raw = op.entity
        if (!raw?.id) throw new Error('操作缺少实体 id')
        const norm = normalizeEntity(def, raw)
        if ('error' in norm) throw new Error(norm.error.message)
        const entity: Entity = { ...norm.entity, id: raw.id }
        const refRule = validateReferences(db, op.resource, entity)
        if (refRule) throw new Error(refRule.message)
        const rule = validateBusinessRules(db, op.resource, entity, String(entity.id))
        if (rule) throw new Error(rule.message)
        const row = entityToRow(def, entity)
        const cols = columnList(def)
        if (op.action === 'create') db.prepare('INSERT INTO "' + def.name + '" (' + cols + ') VALUES (' + cols.split(',').map(() => '?').join(',') + ')').run(...orderedValues(def, row))
        else db.prepare('UPDATE "' + def.name + '" SET ' + assignSet(def) + ' WHERE id = ?').run(...orderedValues(def, row).slice(1), entity.id)
        upsertMultivalue(db, def.name, entity)
        return entity
      }))()
      return { committed: true, results }
    } catch (e) { return err(rep, 400, 'TRANSACTION_FAILED', e instanceof Error ? e.message : String(e)) }
  })

  // ---------- 列表 ----------
  app.get('/api/v1/:resource', async (req: FastifyRequest<{ Params: { resource: string }; Querystring: Query }>, rep) => {
    const db = req.workspace!.db
    const { resource } = req.params
    const def = TABLE_BY_RESOURCE.get(resource)
    if (!def) return err(rep, 404, 'NOT_FOUND', `未知资源 ${resource}`)

    const q = req.query
    const limit = Math.min(1000, Math.max(1, parseInt(q.limit ?? '200', 10) || 200))
    // offset 用于「按页跳转」：cursor 只能顺序翻页，页码跳转需要 offset
    const offset = Math.max(0, parseInt(q.offset ?? '0', 10) || 0)
    const sortFields = sortableFields(resource)
    const filterFields = filterableFields(resource)

    const where: string[] = []
    const params: unknown[] = []

    if (!q.includeDeleted) where.push('"deletedAt" IS NULL')

    /**
     * 过滤操作符：key / key.contains / key.gte / key.lte / key.in / key.ne
     * 之前只支持等值，前端发的 .contains / .gte 会被静默忽略（表现为"筛选没反应"）。
     * 列名一律过 filterFields 白名单，值全部参数绑定，不拼进 SQL。
     */
    const OP_RE = /^(.*)\.(contains|gte|lte|in|ne)$/
    for (const [rawKey, value] of Object.entries(q)) {
      if (value === undefined || value === '') continue
      if (['limit', 'offset', 'cursor', 'sort', 'count', 'includeDeleted', 'fields', 'q'].includes(rawKey)) continue
      const m = rawKey.match(OP_RE)
      const field = m ? m[1] : rawKey
      const op = m ? m[2] : 'eq'
      if (!filterFields.has(field)) continue
      if (op === 'contains') {
        where.push(`${quoted(field)} LIKE ?`)
        params.push(`%${String(value)}%`)
      } else if (op === 'in') {
        const list = String(value).split(',').map((v) => v.trim()).filter(Boolean)
        if (!list.length) continue
        where.push(`${quoted(field)} IN (${list.map(() => '?').join(',')})`)
        params.push(...list)
      } else if (op === 'gte') {
        where.push(`${quoted(field)} >= ?`)
        params.push(value)
      } else if (op === 'lte') {
        where.push(`${quoted(field)} <= ?`)
        params.push(value)
      } else if (op === 'ne') {
        where.push(`${quoted(field)} != ?`)
        params.push(value)
      } else {
        where.push(`${quoted(field)} = ?`)
        params.push(value)
      }
    }

    const sortRaw = q.sort ?? '-updatedAt'
    const sortFieldsList = sortRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((s) => sortFields.has(s.replace(/^-/, '')))
    const effectiveSort = sortFieldsList.length > 0 ? sortFieldsList : ['-updatedAt']
    const sortParts = effectiveSort.map((s) => (s.startsWith('-') ? `${quoted(s.slice(1))} DESC` : `${quoted(s)} ASC`))

    if (q.cursor) {
      const c = decodeCursor(q.cursor)
      if (!c) return err(rep, 400, 'BAD_QUERY', 'cursor 非法')
      // 游标键固定为 (updatedAt, id)：只有「单字段按 updatedAt 排序」时翻页才与
      // 排序键一致，其他排序必须走 offset，否则会漏数据 / 重复数据。
      const primaryField = effectiveSort[0].replace(/^-/, '')
      if (effectiveSort.length !== 1 || primaryField !== 'updatedAt') {
        return err(rep, 400, 'BAD_QUERY', '游标翻页仅支持按 updatedAt 排序，其他排序请使用 offset 分页')
      }
      const desc = effectiveSort[0].startsWith('-')
      // 补 id 同向 tiebreaker，保证 keyset 比较与 ORDER BY 严格一致
      sortParts.push(desc ? '"id" DESC' : '"id" ASC')
      where.push(desc
        ? '("updatedAt" < ? OR ("updatedAt" = ? AND "id" < ?))'
        : '("updatedAt" > ? OR ("updatedAt" = ? AND "id" > ?))')
      params.push(c.updatedAt, c.updatedAt, c.id)
    }

    // 通用关键字：对文本列做 OR LIKE（列名来自 def 白名单，值参数绑定）
    if (q.q && String(q.q).trim()) {
      const textCols = def.cols.filter((c) => c.type === 'text').map((c) => c.name).slice(0, 8)
      if (textCols.length) {
        where.push('(' + textCols.map((c) => `${quoted(c)} LIKE ?`).join(' OR ') + ')')
        for (const _ of textCols) params.push(`%${String(q.q).trim()}%`)
      }
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const rows = db
      .prepare(`SELECT * FROM ${quoted(def.name)} ${whereSql} ORDER BY ${sortParts.join(', ')} LIMIT ? OFFSET ?`)
      .all(...params, limit + 1, offset) as Row[]

    const hasMore = rows.length > limit
    const page = hasMore ? rows.slice(0, limit) : rows
    const items = page.map((r) => rowToEntity(def, r))
    const last = page[page.length - 1]

    const body: { items: Entity[]; nextCursor?: string; total?: number } = { items }
    if (hasMore && last) {
      body.nextCursor = encodeCursor(String(last.updatedAt ?? ''), String(last.id))
    }
    if (q.count === '1' || q.count === 'true') {
      const totalRow = db.prepare(`SELECT COUNT(*) AS c FROM ${quoted(def.name)} ${whereSql}`).get(...params) as {
        c: number
      }
      body.total = Number(totalRow.c)
    }
    return body
  })

  // ---------- 批量 upsert ----------
  app.post(
    '/api/v1/:resource/batch',
    async (req: FastifyRequest<{ Params: { resource: string }; Body: { records?: Entity[]; mode?: string }; Headers: Record<string, string | undefined> }>, rep) => {
      const db = req.workspace!.db
      const { resource } = req.params
      const def = TABLE_BY_RESOURCE.get(resource)
      if (!def) return err(rep, 404, 'NOT_FOUND', `未知资源 ${resource}`)

      const records = req.body?.records
      if (!Array.isArray(records) || records.length === 0) {
        return err(rep, 400, 'VALIDATION_FAILED', 'records 必须为非空数组')
      }
      if (records.length > MAX_BATCH) {
        return err(rep, 413, 'PAYLOAD_TOO_LARGE', `单批上限 ${MAX_BATCH} 条，当前 ${records.length} 条`)
      }

      const replay = lookupIdempotent(db, req.headers['idempotency-key'], 'POST', `/api/v1/${resource}/batch`)
      if (replay) return rep.status(replay.status).send(replay.body)

      const mode = req.body?.mode === 'insert-only' ? 'insert-only' : 'upsert'
      const failures: { index: number; code: string; message: string }[] = []
      let succeeded = 0

      const stmt = mode === 'insert-only'
        ? db.prepare(
            `INSERT INTO ${quoted(def.name)} (${columnList(def)}) VALUES (${columnList(def).split(',').map(() => '?').join(',')})`,
          )
        : db.prepare(
            `INSERT INTO ${quoted(def.name)} (${columnList(def)}) VALUES (${columnList(def).split(',').map(() => '?').join(',')})
             ON CONFLICT(id) DO UPDATE SET ${conflictSet(def)}`,
          )

      // 单事务推进：逐条失败不中断整批（需求 3.5）
      const run = db.transaction((items: Entity[]) => {
        for (let idx = 0; idx < items.length; idx++) {
          const item = items[idx]
          try {
            if (!item || typeof item.id !== 'string' || item.id === '') {
              throw new Error('缺少 id')
            }
            if(locked(db,def.name,item.id,item)) throw new Error('请在对应交接流程中处理')
            const row = entityToRow(def, item)
            stmt.run(...orderedValues(def, row))
            upsertMultivalue(db, def.name, item)
            succeeded++
          } catch (e) {
            failures.push({
              index: idx,
              code: 'REFERENCE_INVALID',
              message: e instanceof Error ? e.message : String(e),
            })
          }
        }
      })
      run(records)

      const body = { succeeded, failed: failures.length, failures }
      saveIdempotent(db, req.headers['idempotency-key'], 'POST', `/api/v1/${resource}/batch`, 200, body)
      return body
    },
  )

  // ---------- 单条 ----------
  app.get('/api/v1/:resource/:id', async (req: FastifyRequest<{ Params: { resource: string; id: string }; Querystring: { includeDeleted?: string } }>, rep) => {
    const db = req.workspace!.db
    const def = TABLE_BY_RESOURCE.get(req.params.resource)
    if (!def) return err(rep, 404, 'NOT_FOUND', `未知资源 ${req.params.resource}`)
    // 与列表一致：默认过滤软删除；归档/恢复场景显式传 includeDeleted=1 才能读到
    const includeDeleted = req.query?.includeDeleted === '1' || req.query?.includeDeleted === 'true'
    const where = includeDeleted ? 'WHERE id = ?' : 'WHERE id = ? AND "deletedAt" IS NULL'
    const row = db.prepare(`SELECT * FROM ${quoted(def.name)} ${where}`).get(req.params.id) as Row | undefined
    if (!row) return err(rep, 404, 'NOT_FOUND', '记录不存在')
    return rowToEntity(def, row)
  })

  // ---------- 创建 ----------
  app.post(
    '/api/v1/:resource',
    async (req: FastifyRequest<{ Params: { resource: string }; Body: Entity; Headers: Record<string, string | undefined> }>, rep) => {
      const db = req.workspace!.db
      const { resource } = req.params
      const def = TABLE_BY_RESOURCE.get(resource)
      if (!def) return err(rep, 404, 'NOT_FOUND', `未知资源 ${resource}`)

      const replay = lookupIdempotent(db, req.headers['idempotency-key'], 'POST', `/api/v1/${resource}`)
      if (replay) return rep.status(replay.status).send(replay.body)

      const body = req.body ?? {}
      if (!body.id || typeof body.id !== 'string') {
        return err(rep, 400, 'VALIDATION_FAILED', '缺少 id')
      }
      if (locked(db,def.name,body.id,body)) return err(rep,409,'LOCKED','请通过交接流程操作')
      const norm = normalizeEntity(def, body)
      if ('error' in norm) return err(rep, 400, norm.error.code, norm.error.message)
      const entity: Entity = { ...norm.entity, id: body.id }
      const refRule = validateReferences(db, resource, entity)
      if (refRule) return err(rep, refRule.status, refRule.code, refRule.message)
      const businessRule = validateBusinessRules(db, resource, entity, body.id)
      if (businessRule) return err(rep, businessRule.status, businessRule.code, businessRule.message)
      // If-None-Match: * —— 已存在则拒绝，避免重试产生重复
      const exists = db.prepare(`SELECT id FROM ${quoted(def.name)} WHERE id = ?`).get(body.id)
      if (exists && req.headers['if-none-match'] === '*') {
        return err(rep, 409, 'VERSION_CONFLICT', '记录已存在')
      }

      const row = entityToRow(def, entity)
      const stmt = db.prepare(
        `INSERT INTO ${quoted(def.name)} (${columnList(def)}) VALUES (${columnList(def).split(',').map(() => '?').join(',')})
         ON CONFLICT(id) DO UPDATE SET ${conflictSet(def)}`,
      )
      try {
        stmt.run(...orderedValues(def, row))
      } catch (e) {
        return err(rep, 400, 'VALIDATION_FAILED', e instanceof Error ? e.message : String(e))
      }
      upsertMultivalue(db, def.name, entity)

      const saved = db.prepare(`SELECT * FROM ${quoted(def.name)} WHERE id = ?`).get(body.id) as Row
      const savedEntity = rowToEntity(def, saved)
      saveIdempotent(db, req.headers['idempotency-key'], 'POST', `/api/v1/${resource}`, 201, savedEntity)
      return rep.status(201).send(savedEntity)
    },
  )

  // ---------- 局部更新 ----------
  app.patch(
    '/api/v1/:resource/:id',
    async (req: FastifyRequest<{ Params: { resource: string; id: string }; Body: Entity; Headers: Record<string, string | undefined> }>, rep) => {
      const db = req.workspace!.db
      const def = TABLE_BY_RESOURCE.get(req.params.resource)
      if (!def) return err(rep, 404, 'NOT_FOUND', `未知资源 ${req.params.resource}`)

      const cur = db.prepare(`SELECT * FROM ${quoted(def.name)} WHERE id = ?`).get(req.params.id) as Row | undefined
      if (!cur) return err(rep, 404, 'NOT_FOUND', '记录不存在')
      if(locked(db,def.name,req.params.id,req.body)) return err(rep,409,'LOCKED','已交接，请按原业务流程处理')
      // If-Match 乐观锁：LWW 策略下不匹配即冲突，交调用方决定覆盖还是合并
      const ifMatch = req.headers['if-match']
      if (ifMatch && ifMatch !== '*') {
        const current = String(cur.updatedAt ?? '')
        if (current !== ifMatch.replace(/^"|"$/g, '')) {
          return rep.status(409).send({
            error: {
              code: 'VERSION_CONFLICT',
              message: '记录已被其他端修改',
              details: { serverUpdatedAt: current },
              requestId: randomUUID(),
            },
          })
        }
      }

      const norm = normalizeEntity(def, req.body ?? {})
      if ('error' in norm) return err(rep, 400, norm.error.code, norm.error.message)
      const refRule = validateReferences(db, req.params.resource, norm.entity)
      if (refRule) return err(rep, refRule.status, refRule.code, refRule.message)
      const merged: Entity = { ...rowToEntity(def, cur), ...norm.entity, id: req.params.id }
      const businessRule = validateBusinessRules(db, req.params.resource, merged, req.params.id)
      if (businessRule) return err(rep, businessRule.status, businessRule.code, businessRule.message)
      const row = entityToRow(def, merged)
      // PATCH 必须推进 updatedAt（P2-1 修复）：与本地模式行为对齐，否则
      // updatedAt 排序、游标分页新鲜度与聚合 sourceVersion 全部失真
      if (def.timestamps !== false) row.updatedAt = new Date().toISOString()
      // UPDATE 上下文没有 excluded.*，必须用「列名 = ?」参数化赋值
      db.prepare(
        `UPDATE ${quoted(def.name)} SET ${assignSet(def)} WHERE id = ?`,
      ).run(...orderedValues(def, row).slice(1), req.params.id)
      upsertMultivalue(db, def.name, merged)

      const saved = db.prepare(`SELECT * FROM ${quoted(def.name)} WHERE id = ?`).get(req.params.id) as Row
      return rowToEntity(def, saved)
    },
  )

  // ---------- 软删除 ----------
  app.delete(
    '/api/v1/:resource/:id',
    async (req: FastifyRequest<{ Params: { resource: string; id: string }; Headers: Record<string, string | undefined> }>, rep) => {
      const db = req.workspace!.db
      const def = TABLE_BY_RESOURCE.get(req.params.resource)
      if (!def) return err(rep, 404, 'NOT_FOUND', `未知资源 ${req.params.resource}`)

      const cur = db.prepare(`SELECT * FROM ${quoted(def.name)} WHERE id = ?`).get(req.params.id) as Row | undefined
      if (!cur) return err(rep, 404, 'NOT_FOUND', '记录不存在')
      if(locked(db,def.name,req.params.id))return err(rep,409,'LOCKED','已交接的凭证不能直接删除')
      const deletionRule = employeeDeletionRule(db, req.params.resource, req.params.id)
      if (deletionRule) return err(rep, deletionRule.status, deletionRule.code, deletionRule.message)

      const ifMatch = req.headers['if-match']
      if (ifMatch && ifMatch !== '*' && String(cur.updatedAt ?? '') !== ifMatch.replace(/^"|"$/g, '')) {
        return rep.status(409).send({
          error: { code: 'VERSION_CONFLICT', message: '记录已被其他端修改', requestId: randomUUID() },
        })
      }

      // 架构设计 3.6：删除一律置位 deletedAt 而非物理删除。
      // 主表和级联子表放进同一个事务：中途失败就整体回滚，不会出现「合同已删、计划还在」的半截数据。
      // 时间戳必须单调递增：同一毫秒内先后撤掉两条单据时，如果戳相同，
      // 恢复主表会把「之前单独删过」的子记录一起复活。这里保证每次删除都拿到不同的戳。
      const now = nextDeletionStamp()
      db.transaction(() => {
        db.prepare(`UPDATE ${quoted(def.name)} SET "deletedAt" = ?, "updatedAt" = ? WHERE id = ?`)
          .run(now, now, req.params.id)
        cascadeSoftDelete(db, def.name, req.params.id, now)
      })()
      return { success: true, deletedAt: now }
    },
  )

  // ---------- 恢复软删除 ----------
  app.post('/api/v1/:resource/:id/restore', async (req: FastifyRequest<{ Params: { resource: string; id: string } }>, rep) => {
    const db = req.workspace!.db
    const def = TABLE_BY_RESOURCE.get(req.params.resource)
    if (!def) return err(rep, 404, 'NOT_FOUND', `未知资源 ${req.params.resource}`)
    const cur = db.prepare(`SELECT "deletedAt" FROM ${quoted(def.name)} WHERE id = ?`).get(req.params.id) as
      | { deletedAt: string | null }
      | undefined
    if (!cur) return err(rep, 404, 'NOT_FOUND', '记录不存在')
    /** 删除时主表与级联子表写的是同一个时间戳，用它认「这一批一起撤的」 */
    const stamp = cur.deletedAt
    db.transaction(() => {
      db.prepare(`UPDATE ${quoted(def.name)} SET "deletedAt" = NULL, "updatedAt" = ? WHERE id = ?`)
        .run(new Date().toISOString(), req.params.id)
      /* 恢复只带回同一批被连带撤销的子表；单独删过的（时间戳不同）留在回收站，不能顺手复活 */
      if (stamp) cascadeRestore(db, def.name, req.params.id, stamp)
    })()
    return { success: true }
  })
}

/**
 * 单调递增的删除时间戳（毫秒精度 ISO 串）。
 * 同一毫秒内连续两次删除也一定拿到不同戳，恢复时才能准确区分「同批级联」与「单独删除」。
 */
let lastDeletionStamp = 0
function nextDeletionStamp(): string {
  const t = Math.max(Date.now(), lastDeletionStamp + 1)
  lastDeletionStamp = t
  return new Date(t).toISOString()
}

/**
 * 主表软删后，把挂在它下面的从表一起软删。
 * 否则删掉合同后，回款计划还留在库里变成孤儿：统计口径虚高、回收站里也看不到。
 * 目前只覆盖「主表一删、从表就没有意义」的关系，子表的子表会递归处理。
 */
const CASCADE_CHILDREN: Record<string, { table: string; column: string }[]> = {
  contracts: [{ table: 'payments', column: 'contractId' }],
  quotes: [{ table: 'quoteItems', column: 'quoteId' }],
  projects: [
    { table: 'payments', column: 'projectId' },
    { table: 'contracts', column: 'projectId' },
    { table: 'quotes', column: 'projectId' },
    { table: 'opsDrawings', column: 'projectId' },
  ],
  opsDrawings: [
    { table: 'opsDrawingPaths', column: 'drawingId' },
    { table: 'opsDrawingSymbols', column: 'drawingId' },
  ],
}

/**
 * 恢复主表时，把同一批被连带软删的子表一起恢复。
 * 判定依据是删除时写入的同一个 deletedAt：同一批次才恢复，之前单独删过的不动。
 */
function cascadeRestore(
  db: import('better-sqlite3').Database,
  table: string,
  id: string,
  stamp: string,
  depth = 0,
): void {
  const children = CASCADE_CHILDREN[table]
  if (!children || depth > 3) return
  for (const child of children) {
    let rows: { id: string }[] = []
    try {
      rows = db
        .prepare(`SELECT id FROM "${child.table}" WHERE "${child.column}" = ? AND "deletedAt" = ?`)
        .all(id, stamp) as { id: string }[]
    } catch {
      continue
    }
    for (const row of rows) {
      db.prepare(`UPDATE "${child.table}" SET "deletedAt" = NULL, "updatedAt" = ? WHERE id = ?`)
        .run(new Date().toISOString(), row.id)
      cascadeRestore(db, child.table, row.id, stamp, depth + 1)
    }
  }
}

function cascadeSoftDelete(
  db: import('better-sqlite3').Database,
  table: string,
  id: string,
  now: string,
  depth = 0,
): void {
  const children = CASCADE_CHILDREN[table]
  if (!children || depth > 3) return
  for (const child of children) {
    let rows: { id: string }[] = []
    try {
      rows = db
        .prepare(`SELECT id FROM "${child.table}" WHERE "${child.column}" = ? AND "deletedAt" IS NULL`)
        .all(id) as { id: string }[]
    } catch {
      continue // 表或列不存在（老库）时跳过，不影响主表删除
    }
    for (const row of rows) {
      db.prepare(`UPDATE "${child.table}" SET "deletedAt" = ?, "updatedAt" = ? WHERE id = ?`).run(now, now, row.id)
      cascadeSoftDelete(db, child.table, row.id, now, depth + 1)
    }
  }
}

function allColumns(def: { cols: { name: string }[]; timestamps?: boolean }): string[] {
  const cols = ['id', ...def.cols.map((c) => c.name)]
  if (!def.cols.some((c) => c.name === 'deletedAt')) cols.push('deletedAt')
  if (def.timestamps !== false) cols.push('createdAt', 'updatedAt')
  return cols
}

function columnList(def: Parameters<typeof allColumns>[0]): string {
  return allColumns(def).map(quoted).join(', ')
}

/** ON CONFLICT DO UPDATE 的赋值列表（不含 id） */
function conflictSet(def: Parameters<typeof allColumns>[0]): string {
  return allColumns(def)
    .filter((c) => c !== 'id')
    .map((c) => `${quoted(c)} = excluded.${quoted(c)}`)
    .join(', ')
}

/** UPDATE ... SET 的参数化赋值列表（不含 id） */
function assignSet(def: Parameters<typeof allColumns>[0]): string {
  return allColumns(def)
    .filter((c) => c !== 'id')
    .map((c) => `${quoted(c)} = ?`)
    .join(', ')
}

/** 按 columnList 的顺序取值 */
function orderedValues(def: Parameters<typeof allColumns>[0], row: Row): unknown[] {
  return allColumns(def).map((c) => (c in row ? row[c] : null))
}

export { TABLE_BY_NAME, SYSTEM_TABLES }
