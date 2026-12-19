'use strict'
/**
 * 补丁：单据状态级复核（95+ 方案 07 / A4）
 *
 * 权限只回答「这个人能不能改这类东西」，还不能回答「这张单现在还能不能改」。
 * 这一层补上单据自身状态的判断，最终由服务端拍板：
 *
 *  1. 已过账的库存单据（stockDocs）不能 PATCH / DELETE。
 *     过账时库存、成本、供应商应付都已经按这张单动过账，
 *     直接改行或删单会让「账」和「单」对不上；正确姿势是作废（走 /stock-docs/void）后重开。
 *  2. 库存流水（stockMoves）是账本，不可改不可删。
 *  3. 已作废的分包流水不能再改（作废是终态，改它等于把冲正账又拧回去）。
 *  4. 项目归档后不再接受新的业务写入（单据、流水、回款、任务、日报、照片），
 *     只允许读和「解除归档」；否则归档项目会被悄悄加上新账。
 *
 * 一律返回 409 + 明确错误码，前端据此提示「去作废重开 / 先解除归档」，而不是抛个 500。
 */

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

/** 归档项目下禁止新增的业务资源（读不受影响） */
const ARCHIVE_BLOCK = new Set([
  'stock-docs',
  'stock-tx',
  'labor-entries',
  'payments',
  'tasks',
  'reports',
  'photos',
  'changes',
  'acceptances',
  'settlements',
  'costs',
  'purchases',
  'orders',
])

const rejectNow = require('./reject-now.cjs')

/**
 * 409 必须真正中止请求。
 * 直接 reply.send() 在有异步 onSend 钩子时不会立刻结束响应，
 * handler 仍会执行（出现「报错但已改数据」），所以统一走 rejectNow。
 */
function fail(reply, code, message) {
  return rejectNow(reply, 409, code, message)
}

function tableExists(db, name) {
  try {
    return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
  } catch {
    return false
  }
}

module.exports = async function docGuards(app) {
  app.addHook('preHandler', async (request, reply) => {
    if (!MUTATING.has(request.method)) return
    const db = request.workspace && request.workspace.db
    if (!db) return

    const pathname = String(request.url || '').split('?')[0]
    const parts = pathname.split('/').filter(Boolean) // ['api','v1',resource,id,...]
    if (parts[0] !== 'api' || parts[1] !== 'v1') return
    const resource = parts[2] || ''
    const id = parts[3] || ''
    const tail = parts[4] || ''

    try {
      /* ---------- 1. 过账单据不可改删（作废请走 /stock-docs/void） ---------- */
      if (resource === 'stock-docs' && id && (request.method === 'PATCH' || request.method === 'PUT' || request.method === 'DELETE')) {
        if (tableExists(db, 'stockDocs') && id !== 'batch') {
          const row = db.prepare('SELECT id, code, "voidedAt" FROM "stockDocs" WHERE id=?').get(id)
          // 已作废的单据同样不许回改（要么重开一张，要么保留痕迹）
          if (row) {
            return fail(
              reply,
              'DOC_IMMUTABLE',
              `单据 ${row.code || id} 已经过账，不能直接改或删。要纠正请作废后重开一张。`,
            )
          }
        }
      }

      /* ---------- 2. 库存流水是账本，不可改删 ---------- */
      if (resource === 'stock-tx' && (request.method === 'PATCH' || request.method === 'PUT' || request.method === 'DELETE')) {
        return fail(reply, 'LEDGER_IMMUTABLE', '库存流水是账本，不能修改或删除；有差错请用盘点或作废原单来纠正。')
      }

      /* ---------- 3. 已作废的分包流水是终态 ---------- */
      if (resource === 'labor-entries' && id && id !== 'batch' && tail !== 'void') {
        if (tableExists(db, 'laborEntries') && (request.method === 'PATCH' || request.method === 'PUT' || request.method === 'DELETE')) {
          const row = db.prepare('SELECT "voidedAt", "voidReason" FROM "laborEntries" WHERE id=?').get(id)
          if (row && row.voidedAt) {
            return fail(reply, 'ENTRY_VOIDED', `这笔流水已作废（${row.voidReason || '未填原因'}），不能再改；如需恢复请重开一笔。`)
          }
        }
      }

      /* ---------- 4. 归档项目不再进新账 ---------- */
      if (ARCHIVE_BLOCK.has(resource) && request.method !== 'DELETE') {
        const body = (request.body && typeof request.body === 'object' ? request.body : {})
        const projectId = String(body.projectId || '')
        if (projectId && tableExists(db, 'projects')) {
          const project = db.prepare('SELECT name, status FROM projects WHERE id=?').get(projectId)
          if (project && project.status === 'archived') {
            return fail(
              reply,
              'PROJECT_ARCHIVED',
              `项目「${project.name}」已归档，不能再新增业务单据。要补账请先解除归档，补完再归档。`,
            )
          }
        }
      }

      /* ---------- 5. 归档项目不允许改自身进度类字段以外的业务（成本重算等） ---------- */
      if (resource === 'costs' && (request.method === 'POST' || request.method === 'PATCH')) {
        const body = (request.body && typeof request.body === 'object' ? request.body : {})
        const projectId = String(body.projectId || '')
        if (projectId && tableExists(db, 'projects')) {
          const project = db.prepare('SELECT name, status FROM projects WHERE id=?').get(projectId)
          if (project && project.status === 'archived') {
            return fail(reply, 'PROJECT_ARCHIVED', `项目「${project.name}」已归档，成本不再变动。`)
          }
        }
      }
    } catch {
      // 状态判断出错不阻断写入，交给业务路由自己的校验；这里只负责把「明确该拦」的拦下来
      return
    }
  })
}