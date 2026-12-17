'use strict'
/**
 * 补丁：成本补录与自动记账
 *
 * 1. 自动 id：POST /api/v1/costs 不传 id 时后端生成（前端不用拼 id）
 * 2. 出库即记成本：材料出库(out/issue)完成后，按 数量×单价 自动生成材料成本，
 *    以 sourceType=stockTx + sourceId=流水id 幂等，改数量/删流水会同步更新或冲销
 * 3. 批量补录：POST /api/v1/costs/bulk 支持一次提交多行（历史账补录）
 * 4. 成本汇总：GET /api/v1/costs/summary 按项目/类别汇总 + 预算执行率 + 毛利
 * 5. 一键重算：POST /api/v1/costs/rebuild 把历史出库流水补记成成本
 *
 * 回滚：从 boot.cjs 补丁列表移除本文件即可，数据不动。
 */

// 与前端 COST_CATEGORY 对齐：设备(device)/工具(tool)/交通(travel)/住宿(lodging) 曾漏配，
// 导致「项目成本」里选这几类保存直接报「成本类别不合法」。
const CATEGORIES = new Set([
  'material', 'labor', 'device', 'tool', 'subcontract', 'travel', 'lodging',
  'transport', 'other', 'machinery', 'tax', 'fee',
])
const CATEGORY_LABEL = {
  material: '材料费', labor: '人工费', machinery: '机械费', transport: '运输费',
  device: '设备费', tool: '工具费', travel: '交通费', lodging: '住宿费',
  subcontract: '分包费', other: '其他费用', tax: '税金', fee: '管理费',
}
const STOCK_OUT_TYPES = new Set(['out', 'issue'])
const COST_RE = /^\/api\/v1\/costs(?:\/([^/]+))?$/

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}
function today() {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  return d.toISOString().slice(0, 10)
}
function nowIso() {
  return new Date().toISOString()
}
function num(v) {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
function send(reply, request, code, message, status = 400, extra) {
  return reply.code(status).send({ error: { code, message, requestId: request.id, ...(extra || {}) } })
}

module.exports = async function costPatch(app) {
  /* ---------- 出库自动记成本 ---------- */
  function syncCostFromTx(db, txId) {
    if (!db || !txId) return null
    let tx = null
    try {
      tx = db.prepare('SELECT * FROM stockTx WHERE id=?').get(txId) || null
    } catch {
      return null
    }
    const existing = db.prepare('SELECT * FROM costs WHERE "sourceType"=? AND "sourceId"=?').get('stockTx', txId)

    // 流水被删 / 不是出库 / 没单价 → 冲销已有成本
    if (!tx || tx.deletedAt || tx.origin === 'void' || tx.toWhere === 'SUPPLIER' || (tx.docId && db.prepare('SELECT voidedAt FROM stockDocs WHERE id=?').get(tx.docId)?.voidedAt) || !STOCK_OUT_TYPES.has(tx.type)) {
      if (existing && !existing.deletedAt) {
        db.prepare('UPDATE costs SET "deletedAt"=?, "updatedAt"=? WHERE id=?').run(nowIso(), nowIso(), existing.id)
        return { action: 'revert', id: existing.id }
      }
      return null
    }

    let mat = null
    try {
      mat = db.prepare('SELECT id, name, unit, "unitPrice" FROM materials WHERE id=?').get(tx.materialId)
    } catch {}
    const price = num(tx.unitPrice) != null ? num(tx.unitPrice) : num(mat && mat.unitPrice) || 0
    const qty = num(tx.quantity) || 0
    const amount = Math.round(qty * price * 100) / 100
    // 领用(issue)与出库(out)在报表里分开叫，才对得上库存页的单据类型
    const verb = tx.type === 'issue' ? '材料领用' : '材料出库'
    const title = `${verb}：${(mat && mat.name) || tx.materialId || '未知物料'} ${qty}${(mat && mat.unit) || ''}`
    const date = tx.date || today()

    if (existing) {
      db.prepare('UPDATE costs SET "projectId"=?, category=?, amount=?, date=?, title=?, remark=?, "deletedAt"=NULL, "updatedAt"=? WHERE id=?')
        .run(tx.projectId || existing.projectId || null, 'material', amount, date, title,
          `自动记账（流水 ${txId}，单价 ${price}）`, nowIso(), existing.id)
      return { action: 'update', id: existing.id, amount }
    }
    const id = newId('cost')
    db.prepare('INSERT INTO costs (id, "projectId", category, amount, date, title, remark, "sourceId", "sourceType", origin, "createdAt", "updatedAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, tx.projectId || null, 'material', amount, date, title, `自动记账（流水 ${txId}，单价 ${price}）`, txId, 'stockTx', 'auto', nowIso(), nowIso())
    return { action: 'create', id, amount }
  }

  /* ---------- 请求前：补 id / 校验 / 记录流水 id ---------- */
  app.addHook('preHandler', async (request, reply) => {
    const pathname = request.url.split('?')[0]
    const db = request.workspace && request.workspace.db
    if (!db) return

    // 记录库存流水，等响应后记账
    const txMatch = /^\/api\/v1\/stock-tx(?:\/([^/]+))?$/.exec(pathname)
    if (txMatch && ['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method)) {
      const body = request.body && typeof request.body === 'object' ? request.body : {}
      request.__costTxId = txMatch[1] || (typeof body.id === 'string' ? body.id : null)
      return
    }

    if (request.method !== 'POST') return
    const m = COST_RE.exec(pathname)
    if (!m) return
    // /costs/bulk、/costs/rebuild 等子路径走自己的处理逻辑，不当成单条补录
    if (m[1] && ['bulk', 'summary', 'rebuild'].includes(m[1])) return
    const body = request.body && typeof request.body === 'object' ? request.body : {}

    // 生成 id + 默认值
    if (!body.id) body.id = newId('cost')
    if (!body.date) body.date = today()
    if (!body.category) body.category = 'other'
    if (!body.origin) body.origin = 'manual'
    if (!body.createdAt) body.createdAt = nowIso()
    body.updatedAt = nowIso()
    request.body = body

    if (!CATEGORIES.has(String(body.category))) {
      return send(reply, request, 'INVALID_CATEGORY', `成本类别不合法：${body.category}，可选 ${[...CATEGORIES].join('/')}`)
    }
    const amount = num(body.amount)
    if (amount === null || amount <= 0) {
      return send(reply, request, 'INVALID_AMOUNT', '金额必须是大于 0 的数字')
    }
    if (amount > 100000000) {
      return send(reply, request, 'INVALID_AMOUNT', '金额过大，请核对（上限 1 亿）')
    }
    if (!body.projectId) {
      return send(reply, request, 'PROJECT_REQUIRED', '补录成本必须指定项目')
    }
    let proj = null
    try {
      proj = db.prepare('SELECT id, name FROM projects WHERE id=? AND "deletedAt" IS NULL').get(body.projectId)
    } catch {}
    if (!proj) {
      return send(reply, request, 'PROJECT_NOT_FOUND', `项目不存在：${body.projectId}`)
    }
    if (!body.title) body.title = `${CATEGORY_LABEL[body.category] || '成本'}补录`
  })

  /* ---------- 响应后：出库流水落地成本 ---------- */
  app.addHook('onResponse', async (request, reply) => {
    if (reply.statusCode < 200 || reply.statusCode >= 300) return
    const db = request.workspace && request.workspace.db
    if (!db || !request.__costTxId) return
    try {
      const r = syncCostFromTx(db, request.__costTxId)
      if (r) app.log.info({ tx: request.__costTxId, ...r }, '[cost] 出库成本已同步')
    } catch (e) {
      app.log.warn({ err: e && e.message }, '[cost] 出库成本同步失败')
    }
  })

  /* ---------- 汇总 ---------- */
  function summaryOf(db, projectId) {
    const rows = projectId
      ? db.prepare('SELECT category, COUNT(*) n, SUM(amount) amount FROM costs WHERE "deletedAt" IS NULL AND "projectId"=? GROUP BY category').all(projectId)
      : db.prepare('SELECT category, COUNT(*) n, SUM(amount) amount FROM costs WHERE "deletedAt" IS NULL GROUP BY category').all()
    const byCat = rows.map((r) => ({
      category: r.category,
      label: CATEGORY_LABEL[r.category] || r.category,
      count: r.n,
      amount: Math.round((r.amount || 0) * 100) / 100,
    }))
    const total = Math.round(byCat.reduce((s, r) => s + r.amount, 0) * 100) / 100
    const auto = db.prepare(
      projectId
        ? "SELECT COUNT(*) n, COALESCE(SUM(amount),0) amount FROM costs WHERE \"deletedAt\" IS NULL AND origin='auto' AND \"projectId\"=?"
        : "SELECT COUNT(*) n, COALESCE(SUM(amount),0) amount FROM costs WHERE \"deletedAt\" IS NULL AND origin='auto'",
    ).get(...(projectId ? [projectId] : []))
    const projects = db.prepare('SELECT id, name, "contractAmount", "budgetCost" FROM projects WHERE "deletedAt" IS NULL').all()
    const perProject = projects.map((p) => {
      const cost = db.prepare('SELECT COALESCE(SUM(amount),0) c FROM costs WHERE "deletedAt" IS NULL AND "projectId"=?').get(p.id).c
      const contract = p.contractAmount || 0
      const budget = p.budgetCost || 0
      return {
        id: p.id,
        name: p.name,
        contractAmount: contract,
        budgetCost: budget,
        cost: Math.round(cost * 100) / 100,
        budgetUsage: budget > 0 ? Math.round((cost / budget) * 1000) / 10 : null,
        margin: contract > 0 ? Math.round((contract - cost) * 100) / 100 : null,
        marginRate: contract > 0 ? Math.round(((contract - cost) / contract) * 1000) / 10 : null,
      }
    })
    return {
      total,
      byCategory: byCat,
      autoRecorded: { count: auto.n, amount: Math.round((auto.amount || 0) * 100) / 100 },
      projects: perProject,
    }
  }

  app.get('/api/v1/costs/summary', async (request, reply) => {
    const db = request.workspace && request.workspace.db
    if (!db) return send(reply, request, 'NO_WORKSPACE', '未选择工作区', 400)
    const projectId = (request.query && request.query.projectId) || null
    return { data: summaryOf(db, projectId), categories: CATEGORY_LABEL }
  })

  /* ---------- 批量补录 ---------- */
  app.post('/api/v1/costs/bulk', async (request, reply) => {
    const db = request.workspace && request.workspace.db
    if (!db) return send(reply, request, 'NO_WORKSPACE', '未选择工作区', 400)
    const role = request.session && request.session.role
    if (role === 'worker') return send(reply, request, 'ROLE_FORBIDDEN', '一线账号不能补录成本', 403)

    const items = (request.body && Array.isArray(request.body.items)) ? request.body.items : null
    if (!items || !items.length) return send(reply, request, 'VALIDATION_FAILED', 'items 不能为空')
    if (items.length > 500) return send(reply, request, 'TOO_MANY', '一次最多 500 行')

    const created = []
    const failed = []
    const ins = db.prepare('INSERT INTO costs (id, "projectId", category, amount, date, title, remark, origin, "createdAt", "updatedAt") VALUES (?,?,?,?,?,?,?,?,?,?)')
    items.forEach((raw, i) => {
      const b = raw && typeof raw === 'object' ? raw : {}
      const cat = String(b.category || 'other')
      const amount = num(b.amount)
      if (!CATEGORIES.has(cat)) return failed.push({ row: i + 1, reason: `类别不合法：${cat}` })
      if (amount === null || amount <= 0) return failed.push({ row: i + 1, reason: `金额不合法：${b.amount}` })
      if (!b.projectId) return failed.push({ row: i + 1, reason: '缺少项目' })
      try {
        const proj = db.prepare('SELECT id FROM projects WHERE id=? AND "deletedAt" IS NULL').get(b.projectId)
        if (!proj) return failed.push({ row: i + 1, reason: `项目不存在：${b.projectId}` })
        const id = newId('cost')
        ins.run(id, b.projectId, cat, Math.round(amount * 100) / 100, b.date || today(),
          b.title || `${CATEGORY_LABEL[cat] || '成本'}补录`, b.remark || '', 'import', nowIso(), nowIso())
        created.push({ row: i + 1, id })
      } catch (e) {
        failed.push({ row: i + 1, reason: (e && e.message) || '写入失败' })
      }
    })
    app.log.info({ created: created.length, failed: failed.length }, '[cost] 批量补录')
    return { data: { created: created.length, failed, ids: created.map((c) => c.id) } }
  })

  /* ---------- 一键重算（历史出库补账） ---------- */
  app.post('/api/v1/costs/rebuild', async (request, reply) => {
    const db = request.workspace && request.workspace.db
    if (!db) return send(reply, request, 'NO_WORKSPACE', '未选择工作区', 400)
    const role = request.session && request.session.role
    if (role === 'worker') return send(reply, request, 'ROLE_FORBIDDEN', '一线账号不能重算成本', 403)

    let txs = []
    try {
      txs = db.prepare("SELECT id FROM stockTx WHERE COALESCE(\"deletedAt\",'')='' AND type IN ('out','issue')").all()
    } catch (e) {
      return send(reply, request, 'QUERY_FAILED', e.message, 500)
    }
    let created = 0, updated = 0, skipped = 0
    for (const t of txs) {
      const r = syncCostFromTx(db, t.id)
      if (!r) skipped++
      else if (r.action === 'create') created++
      else if (r.action === 'update') updated++
    }
    return { data: { scanned: txs.length, created, updated, skipped } }
  })

  app.log.info('[cost] 成本补录与自动记账已启用（出库即记料费 / 批量补录 / 汇总与毛利）')
}