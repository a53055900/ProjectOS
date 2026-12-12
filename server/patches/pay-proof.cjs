'use strict'
/**
 * 补丁：分包付款必须带凭证
 *
 * 规矩：只要 type = 付款，就必须挂一个已经上传成功的凭证文件（转账回单 / 收据 /
 * 签字白条照片）。没有文件一律拒收，返回 VOUCHER_REQUIRED。
 *
 * 为什么放在服务端：前端校验随手改一行就绕过去了，账要「有据可查」，
 * 卡点必须在写库之前。批量接口（/labor-entries/batch）也逐条校验。
 *
 * 本地库里没有附件概念，这条规则只在本服务端生效；离线演示数据不受影响，
 * 但同一份数据一旦推到线上，缺凭证的付款就再也写不进去。
 */

const RESOURCE = '/api/v1/labor-entries'

function isPay(type) {
  return String(type || '') === '付款'
}

function blobOk(db, fileId) {
  if (!fileId) return false
  try {
    const row = db.prepare('SELECT id, size, "deletedAt" FROM blobs WHERE id=?').get(String(fileId))
    if (!row || row.deletedAt) return false
    return Number(row.size || 0) > 0
  } catch {
    return false
  }
}

function reject(reply, message) {
  return reply.code(400).send({
    error: {
      code: 'VOUCHER_REQUIRED',
      message,
      requestId: String(reply.request && reply.request.id ? reply.request.id : ''),
    },
  })
}

module.exports = async function payProof(app) {
  const check = (db, entity, existing) => {
    if (!isPay(entity.type != null ? entity.type : existing && existing.type)) return null
    const fileId = entity.voucherFileId != null ? entity.voucherFileId : existing && existing.voucherFileId
    if (!blobOk(db, fileId)) {
      return '付款必须上传凭证（转账回单、收据或签字单照片），没有凭证的付款不予入账'
    }
    const amount = Number(entity.amount != null ? entity.amount : existing && existing.amount) || 0
    if (amount <= 0) return '付款金额必须大于 0'
    return null
  }

  app.addHook('preHandler', async (request, reply) => {
    const method = request.method
    if (method !== 'POST' && method !== 'PATCH' && method !== 'PUT') return
    const pathname = String(request.url || '').split('?')[0]
    if (!pathname.startsWith(RESOURCE)) return
    if (!/^\/api\/v1\/labor-entries(\/[^/]+)?$/.test(pathname)) return
    const db = request.workspace && request.workspace.db
    if (!db) return

    const body = request.body || {}
    const tail = pathname.split('/')[4] || ''

    try {
      // 批量：逐条校验，任一条付款缺凭证整批拒收（避免半截入账）
      if (tail === 'batch') {
        const ops = Array.isArray(body.operations) ? body.operations : []
        for (let i = 0; i < ops.length; i += 1) {
          const op = ops[i] || {}
          if (op.action !== 'create' && op.action !== 'update') continue
          const entity = op.entity || {}
          let existing = null
          const id = entity.id || op.id
          if (id) {
            try {
              existing = db.prepare('SELECT * FROM "laborEntries" WHERE id=?').get(String(id)) || null
            } catch {
              existing = null
            }
          }
          const msg = check(db, entity, existing)
          if (msg) return reject(reply, `${msg}（第 ${i + 1} 条）`)
        }
        return
      }

      if (method === 'POST') {
        const msg = check(db, body, null)
        if (msg) return reject(reply, msg)
        return
      }

      // PATCH /:id —— 只改备注也要能过，只有「付款」才卡凭证
      let existing = null
      try {
        existing = db.prepare('SELECT * FROM "laborEntries" WHERE id=?').get(tail) || null
      } catch {
        existing = null
      }
      if (!existing) return
      const msg = check(db, body, existing)
      if (msg) return reject(reply, msg)
    } catch (e) {
      app.log.warn({ err: e && e.message }, '[pay-proof] 凭证校验异常，放行交给通用校验')
    }
  })

  app.log.info('[pay-proof] 付款凭证强校验已启用')
}