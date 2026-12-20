'use strict'
const rejectNow = require('./reject-now.cjs')
/**
 * 补丁：业务闭环 + 写入校验
 *
 * 1. 项目状态收紧为 8 种（含 archived 兼容旧数据）
 * 2. 库存强制走流水：materials.stock 不接受直接修改（静默忽略并记录）
 * 3. 流水驱动库存：新增/修改/删除 stockTx 时自动同步 materials.stock
 * 4. 负库存拦截：出库/领用数量超过当前库存时拒绝（可用 ALLOW_NEGATIVE_STOCK=1 关闭）
 * 5. 关键数值/范围校验：工时、进度、金额、数量等
 * 6. 归档只读：已归档项目的子数据禁止新增/修改；仅允许“取消归档”
 * 7. 工具借还兜底：tool-loans 借出/归还/删除时同步 tools.status 与 keeperId
 *
 * 成本记账不在此文件——dist 内置 P0-4 钩子（日报/设备/售后/整改/出库五类），
 * 由 RECALC_HOOK_MODE=on 启用，重复实现会双记。
 */

const STATUS_ALLOWED = new Set([
  'planning',
  'surveyed',
  'procuring',
  'building',
  'debugging',
  'accepting',
  'completed',
  'settled',
  'archived',
])

const STATUS_LABEL = {
  planning: '筹备中',
  surveyed: '勘察中',
  procuring: '采购中',
  building: '施工中',
  debugging: '调试中',
  accepting: '待验收',
  settled: '已结算',
  completed: '已完成',
  archived: '已归档',
}

// 出入库类型对库存的方向：进货/返库为正，出库/领用为负
const STOCK_IN_TYPES = new Set(['in', 'return'])
const STOCK_OUT_TYPES = new Set(['out', 'issue'])

// 数值校验规则：仅校验 body 中实际出现的字段；min/max 为闭区间
const NUM_RULES = {
  'stock-tx': {
    quantity: { label: '数量', min: 0, exclusiveMin: true },
    unitPrice: { label: '单价', min: 0 },
  },
  reports: {
    hours: { label: '工时', min: 0, max: 24 },
  },
  tasks: {
    progress: { label: '进度', min: 0, max: 100 },
    weight: { label: '权重', min: 0 },
    budgetHours: { label: '预算工时', min: 0 },
  },
  projects: {
    progress: { label: '进度', min: 0, max: 100 },
    contractAmount: { label: '合同额', min: 0 },
    budgetCost: { label: '预算成本', min: 0 },
    paidAmount: { label: '已付金额', min: 0 },
  },
  costs: {
    amount: { label: '成本金额', min: 0 },
  },
  materials: {
    unitPrice: { label: '单价', min: 0 },
    safeStock: { label: '安全库存', min: 0 },
    planQty: { label: '计划数量', min: 0 },
  },
  payments: { amount: { label: '金额', min: 0 } },
  contracts: { amount: { label: '合同金额', min: 0 } },
}

// 这些资源的子数据归属项目，归档后锁定
const PROJECT_CHILD_RESOURCES = new Set([
  'tasks', 'reports', 'costs', 'photos', 'stock-tx', 'issues', 'tickets',
  'acceptances', 'contracts', 'payments', 'changes', 'docs', 'progress-logs',
  'bom-items', 'work-qty', 'delays', 'messages',
])

const TX_RE = /^\/api\/v1\/stock-tx(?:\/([^/]+))?$/
const LOAN_RE = /^\/api\/v1\/tool-loans(?:\/([^/]+))?$/
const RES_RE = /^\/api\/v1\/([a-z0-9-]+)(?:\/([^/]+))?\/?$/

function send(reply, request, code, message, status = 400, extra) {
  return reply.code(status).send({ error: { code, message, requestId: request.id, ...(extra || {}) } })
}

function toNum(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : NaN
}

function tableOf(resource) {
  return resource.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase())
}

function getTx(db, id) {
  try {
    return db.prepare('SELECT * FROM stockTx WHERE id=?').get(id) || null
  } catch {
    return null
  }
}

function getDoc(db, id) {
  try {
    return db.prepare('SELECT * FROM stockDocs WHERE id=?').get(id) || null
  } catch {
    return null
  }
}

function getLoan(db, id) {
  try {
    return db.prepare('SELECT * FROM toolLoans WHERE id=?').get(id) || null
  } catch {
    return null
  }
}

function effectOf(tx) {
  if (!tx || tx.deletedAt) return 0
  const q = Number(tx.quantity) || 0
  if (STOCK_IN_TYPES.has(tx.type)) return q
  if (STOCK_OUT_TYPES.has(tx.type)) return -q
  return 0
}

/**
 * 入库维护移动加权平均单价：(旧量×旧价 + 入量×入价) / 总量。
 * 口径必须落在服务端：客户端 PATCH materials 会被版本号拦掉（409），
 * 而库存本来就已经由流水驱动，均价也跟着走流水才不会出现「库存 55 台、均价还是旧值」。
 */
function applyAvgPrice(db, materialId, inQty, inPrice) {
  const qty = Number(inQty) || 0
  const price = Number(inPrice) || 0
  if (!materialId || qty <= 0 || price <= 0) return false
  try {
    const row = db.prepare('SELECT stock, "unitPrice" FROM materials WHERE id=?').get(materialId)
    if (!row) return false
    const afterQty = Math.max(0, Number(row.stock) || 0)
    const beforeQty = Math.max(0, afterQty - qty) // 此刻 stock 已含本次入库
    const beforeAmount = beforeQty * (Number(row.unitPrice) || 0)
    const total = beforeQty + qty
    if (total <= 0) return false
    const next = Math.round(((beforeAmount + qty * price) / total) * 100) / 100
    db.prepare('UPDATE materials SET "unitPrice"=?, "updatedAt"=? WHERE id=?').run(next, new Date().toISOString(), materialId)
    return true
  } catch {
    return false
  }
}

function applyStock(db, materialId, delta) {
  if (!materialId || !delta) return false
  try {
    db.prepare('UPDATE materials SET stock = COALESCE(stock,0) + ?, "updatedAt"=? WHERE id=?').run(
      delta,
      new Date().toISOString(),
      materialId,
    )
    return true
  } catch {
    return false
  }
}

const colCache = new Map()
function tableHasColumn(db, table, col) {
  const key = `${table}.${col}`
  if (colCache.has(key)) return colCache.get(key)
  let ok = false
  try {
    ok = db.prepare(`PRAGMA table_info("${table}")`).all().some((c) => c.name === col)
  } catch {}
  colCache.set(key, ok)
  return ok
}

function resolveProjectId(db, resource, id, body) {
  if (body && typeof body.projectId === 'string' && body.projectId) return body.projectId
  if (!id) return null
  const table = tableOf(resource)
  if (!tableHasColumn(db, table, 'projectId')) return null
  try {
    const row = db.prepare(`SELECT "projectId" FROM "${table}" WHERE id=?`).get(id)
    return row && row.projectId ? row.projectId : null
  } catch {
    return null
  }
}

module.exports = async function business(app) {
  app.decorate('statusMeta', { allowed: [...STATUS_ALLOWED], label: STATUS_LABEL })

  const allowNegative = String(process.env.ALLOW_NEGATIVE_STOCK || '').toLowerCase() === '1'

  // ---------- 请求前 ----------
  app.addHook('preHandler', async (request, reply) => {
    const pathname = request.url.split('?')[0]
    const db = request.workspace && request.workspace.db
    if (!db) return

    const method = request.method
    const isWrite = method === 'POST' || method === 'PATCH' || method === 'PUT'
    const body = request.body && typeof request.body === 'object' ? request.body : {}

    // 恢复软删资源：放行（不属于编辑内容）
    if (/\/restore$/.test(pathname)) return

    const resMatch = RES_RE.exec(pathname)
    const resource = resMatch ? resMatch[1] : null
    const urlId = resMatch && resMatch[2] ? decodeURIComponent(resMatch[2]) : null

    // 0. 动作级权限兜底：前端按角色隐藏的按钮，接口也要拦住（一线账号只能干活，不能改项目生死和收钱）
    if (request.session && request.session.role === 'worker' && resource) {
      let denied = null
      if (resource === 'projects' && method === 'DELETE') denied = '删除项目'
      else if (resource === 'projects' && method === 'POST' && /\/restore$/.test(pathname)) denied = '恢复项目'
      else if (resource === 'projects' && method === 'PATCH' && body.status === 'archived') denied = '归档项目'
      else if (resource === 'payments' && method === 'POST') denied = '登记回款'
      if (denied) {
        return send(reply, request, 'ROLE_FORBIDDEN', `一线账号没有「${denied}」的权限，请联系项目负责人操作`, 403)
      }
    }

    // 1. 项目状态枚举校验
    if ((method === 'POST' || method === 'PATCH') && resource === 'projects') {
      if (typeof body.status === 'string' && body.status && !STATUS_ALLOWED.has(body.status)) {
        return send(
          reply,
          request,
          'INVALID_PROJECT_STATUS',
          `项目状态不合法：${body.status}。允许值：${[...STATUS_ALLOWED].join(' / ')}`,
        )
      }
    }

    // 2. 数值/范围校验
    if (isWrite && resource && NUM_RULES[resource]) {
      for (const [field, rule] of Object.entries(NUM_RULES[resource])) {
        if (!Object.prototype.hasOwnProperty.call(body, field)) continue
        const n = toNum(body[field])
        if (n === null) continue // 空值交给必填校验/默认值
        if (Number.isNaN(n)) {
          return send(reply, request, 'INVALID_NUMBER', `${rule.label || field}必须是数字`)
        }
        if (rule.min !== undefined) {
          if (rule.exclusiveMin ? n <= rule.min : n < rule.min) {
            return send(reply, request, 'VALUE_OUT_OF_RANGE', `${rule.label || field}必须大于${rule.min}`)
          }
        }
        if (rule.max !== undefined && n > rule.max) {
          return send(reply, request, 'VALUE_OUT_OF_RANGE', `${rule.label || field}不能超过 ${rule.max}`)
        }
      }
    }

    // 3. 材料库存禁止直接改写（静默剥离，不打断前端）
    if (method === 'PATCH' && resource === 'materials' && Object.prototype.hasOwnProperty.call(body, 'stock')) {
      let cur = null
      try {
        cur = db.prepare('SELECT stock FROM materials WHERE id=?').get(urlId)
      } catch {}
      if (cur) {
        const next = Number(body.stock)
        if (Number.isFinite(next) && next !== Number(cur.stock)) {
          app.log.warn(
            { materialId: urlId, from: cur.stock, to: next },
            '[business] 拒绝直接改写库存，请走出入库流水',
          )
        }
      }
      delete body.stock
    }

    // 4. 归档只读保护（仅拦截新增/修改；删除为软删可恢复，不在此拦）
    if (isWrite && resource) {
      try {
        if (resource === 'projects' && urlId) {
          const cur = db.prepare('SELECT status FROM projects WHERE id=?').get(urlId)
          // 已归档项目：只有“把状态改出 archived（取消归档）”这一个动作允许
          if (cur && cur.status === 'archived') {
            const unarchive = typeof body.status === 'string' && body.status !== 'archived' && STATUS_ALLOWED.has(body.status)
            const onlyStatus = Object.keys(body).every((k) => k === 'status')
            if (!(unarchive && onlyStatus)) {
              return send(reply, request, 'PROJECT_ARCHIVED_READONLY', '项目已归档，内容为只读；如需修改请先“取消归档”', 409)
            }
          }
        } else if (PROJECT_CHILD_RESOURCES.has(resource)) {
          const pid = resolveProjectId(db, resource, urlId, body)
          if (pid) {
            const p = db.prepare('SELECT status,name FROM projects WHERE id=?').get(pid)
            if (p && p.status === 'archived') {
              return send(reply, request, 'PROJECT_ARCHIVED_READONLY', `项目「${p.name || pid}」已归档，不能新增或修改${resource}记录；请先取消归档`, 409)
            }
          }
        }
      } catch (e) {
        app.log.warn({ err: e && e.message }, '[business] 归档校验异常（放行）')
      }
    }

    // 5. 流水：记录变更前（含 DELETE，用于删单回滚）+ 写入时负库存预检
    const txm = TX_RE.exec(pathname)
    if (txm) {
      const id = urlId || (typeof body.id === 'string' ? body.id : null)
      const before = id ? getTx(db, id) : null
      request.__txId = id
      request.__txBefore = before

      if (method !== 'POST' && method !== 'PATCH') return

      /**
       * 流水来源校验（r200）：POST 直接建流水必须挂在一张真实单据下，
       * 否则绕过单据就能改库存 —— 单据闭环就破了。
       * 唯一例外是盘点调整：origin=manual 且 remark 以「盘点」开头（系统生成的盘盈/盘亏流水）。
       */
      if (method === 'POST') {
        const docId = typeof body.docId === 'string' && body.docId ? body.docId : null
        const origin = String(body.origin || '')
        const remark = String(body.remark || '')
        const isStocktake = origin === 'manual' && /^盘点/.test(remark)
        if (docId) {
          const doc = getDoc(db, docId)
          if (!doc) {
            return rejectNow(reply, 409, 'TX_DOC_NOT_FOUND', '该流水挂靠的库存单据不存在，不能直接建流水')
          }
          if (doc.deletedAt) {
            return rejectNow(reply, 409, 'TX_DOC_DELETED', '该流水挂靠的库存单据已删除，不能继续建流水')
          }
          if (doc.voidedAt) {
            return rejectNow(reply, 409, 'TX_DOC_VOIDED', `单据 ${doc.code || doc.id} 已作废，不能再产生流水`)
          }
          const docProject = doc.projectId || null
          const bodyProject = typeof body.projectId === 'string' ? body.projectId : null
          if (!isStocktake && docProject && bodyProject && docProject !== bodyProject) {
            return rejectNow(reply, 409, 'TX_DOC_PROJECT_MISMATCH', '流水所属项目与单据不一致')
          }
        } else if (!isStocktake) {
          return rejectNow(
            reply,
            409,
            'TX_REQUIRES_DOC',
            '库存流水必须由库存单据产生（缺 docId）。盘点调整请走盘点入口，不要直接建流水',
          )
        }
      }

      const mergedType = body.type ?? (before && before.type)
      const mergedQty = toNum(body.quantity) ?? (before ? Number(before.quantity) : null)
      const mergedMat = body.materialId ?? (before && before.materialId)

      if (
        !allowNegative &&
        mergedMat &&
        mergedQty !== null &&
        STOCK_OUT_TYPES.has(mergedType)
      ) {
        // 计算该物料在“本次写入后”的库存
        let stock = 0
        const mat = db.prepare('SELECT stock FROM materials WHERE id=?').get(mergedMat)
        stock = mat ? Number(mat.stock) || 0 : 0

        // PATCH 且物料未变：当前 stock 已含旧流水影响，先回滚旧影响
        if (before && before.materialId === mergedMat) {
          stock -= effectOf(before)
        }
        // 应用新流水影响（出库为负）
        const afterEffect = (STOCK_OUT_TYPES.has(mergedType) ? -mergedQty : mergedQty)
        const finalStock = stock + afterEffect

        if (finalStock < -1e-9) {
          const need = mergedQty
          const available = Math.max(0, stock)
          return send(
            reply,
            request,
            'INSUFFICIENT_STOCK',
            `库存不足：当前可用 ${available}，本次${mergedType === 'issue' ? '领用' : '出库'} ${need}，缺口 ${Math.ceil((need - available) * 100) / 100}。请先办理入库或核对数量`,
            409,
            { available, requested: need },
          )
        }
      }
    }

    // 6. 工具借还：记录变更前
    const lm = LOAN_RE.exec(pathname)
    if (lm) {
      const id = urlId || (typeof body.id === 'string' ? body.id : null)
      request.__loanId = id
    }
  })

  // ---------- 响应后：库存同步 + 工具状态兜底 ----------
  app.addHook('onResponse', async (request, reply) => {
    if (reply.statusCode < 200 || reply.statusCode >= 300) return
    const db = request.workspace && request.workspace.db
    if (!db) return

    // 库存流水落地
    const txId = request.__txId
    if (txId) {
      const before = request.__txBefore || null
      const after = getTx(db, txId)
      const oldEffect = effectOf(before)
      const newEffect = effectOf(after)
      const oldMat = before ? before.materialId : null
      const newMat = after ? after.materialId : null

      if (oldEffect !== newEffect || oldMat !== newMat) {
        if (oldMat && oldMat !== newMat) {
          applyStock(db, oldMat, -oldEffect)
          applyStock(db, newMat, newEffect)
        } else if (oldMat) {
          applyStock(db, oldMat, newEffect - oldEffect)
        } else if (newMat) {
          applyStock(db, newMat, newEffect)
        }
        app.log.info({ txId, oldEffect, newEffect, material: newMat || oldMat }, '[business] 库存已按流水同步')
      }
      // 入库：顺手把移动加权均价摊平（只有新增的入库流水才摊，改单/删单不重复摊）
      if (after && !before && newMat && after.type === 'in') {
        applyAvgPrice(db, newMat, after.quantity, after.unitPrice)
      }
    }

    // 工具借还状态兜底（以 actualReturnAt 为准；软删视为释放）
    const loanId = request.__loanId
    if (loanId) {
      try {
        const loan = getLoan(db, loanId)
        if (!loan || loan.deletedAt || loan.actualReturnAt || loan.status === 'returned') {
          const toolId = loan ? loan.toolId : null
          if (toolId) {
            const tool = db.prepare('SELECT status, keeperId FROM tools WHERE id=?').get(toolId)
            if (tool && (tool.status === 'borrowed' || tool.keeperId)) {
              db.prepare('UPDATE tools SET status=?, "keeperId"=NULL, "updatedAt"=? WHERE id=?').run(
                'available', new Date().toISOString(), toolId,
              )
            }
          }
        } else {
          const tool = db.prepare('SELECT status, keeperId FROM tools WHERE id=?').get(loan.toolId)
          if (tool && (tool.status !== 'borrowed' || tool.keeperId !== loan.employeeId)) {
            db.prepare('UPDATE tools SET status=?, "keeperId"=?, "updatedAt"=? WHERE id=?').run(
              'borrowed', loan.employeeId || null, new Date().toISOString(), loan.toolId,
            )
          }
        }
      } catch (e) {
        app.log.warn({ err: e && e.message }, '[business] 工具状态同步失败')
      }
    }
  })

  app.log.info('[business] 业务补丁已装载（8状态 / 库存流水+负库存拦截 / 数值校验 / 归档只读 / 工具联动）')
}
