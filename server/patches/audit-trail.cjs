'use strict'
/**
 * 补丁：全量操作留痕（谁、什么时候、在什么机器上、对哪条数据、改了哪几个字段）
 *
 * 做法：挂在 onResponse 上，凡是写请求（POST / PATCH / PUT / DELETE）且成功落库，
 * 就往 auditLogs 追加一条。补丁层实现的好处是一次覆盖所有模块——以后新加的表、
 * 新加的页面自动有留痕，不用每张表单独写一遍。
 *
 * 记录粒度：
 *   - create：记录提交的字段值（敏感字段脱敏）
 *   - update：只记录这次真正传了的字段，before 取旧值，after 取新值
 *   - delete：before 存整行快照，删除之后也能查回来当时是什么
 *
 * 不记录：登录/改密等 auth 接口（避免密码进日志）、审计表自身、GET 读取。
 */

const SKIP = [/^\/api\/v1\/auth(\/|$)/, /^\/api\/v1\/audit-logs(\/|$)/]
const SECRET = /pass(word)?|secret|token|csrf/i
const MAX_TEXT = 900

function kebabToCamel(s) {
  return String(s).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
}

function nowIso() {
  return new Date().toISOString()
}

function clip(v) {
  if (v == null) return v
  if (typeof v === 'number' || typeof v === 'boolean') return v
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…(${s.length}字)` : s
}

function summarize(obj) {
  const out = {}
  if (!obj || typeof obj !== 'object') return out
  for (const [k, v] of Object.entries(obj)) {
    if (['updatedAt', 'createdAt', 'deletedAt'].includes(k)) continue
    out[k] = SECRET.test(k) ? '***' : clip(v)
  }
  return out
}

function pick(row, keys) {
  const out = {}
  for (const k of keys) if (row && Object.prototype.hasOwnProperty.call(row, k)) out[k] = clip(row[k])
  return out
}

function tableExists(db, name) {
  try {
    return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
  } catch {
    return false
  }
}

function view(db, table, id) {
  if (!id || !tableExists(db, table)) return null
  try {
    return db.prepare(`SELECT * FROM "${table}" WHERE id=?`).get(String(id)) || null
  } catch {
    return null
  }
}

/** nginx 反代后 request.ip 恒为 127.0.0.1，真实来源在 X-Forwarded-For 第一个 */
function clientIp(request) {
  const xff = request.headers && (request.headers['x-forwarded-for'] || request.headers['x-real-ip'])
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim()
  return request.ip || '—'
}

function operatorOf(db, session) {
  let name = (session && session.username) || ''
  const empId = session && session.employeeId
  if (empId && tableExists(db, 'employees')) {
    try {
      const emp = db.prepare('SELECT name FROM employees WHERE id=?').get(empId)
      if (emp && emp.name) name = emp.name
    } catch {
      /* 查不到就用账号名 */
    }
  }
  return { id: empId || (session && session.username) || '', name: name || '未知操作人' }
}

module.exports = async function auditTrail(app) {
  // onResponse 里 reply.payload 可能已经释放，先在 onSend 把 JSON 响应抓下来，
  // 否则「新增」拿不到服务端生成的 id，附件的文件名也留不下来。
  app.addHook('onSend', async (request, reply, payload) => {
    try {
      if (['POST', 'PUT', 'PATCH'].includes(request.method) && typeof payload === 'string') {
        request.__auditPayload = payload
      }
    } catch {
      /* 抓不到不影响发送 */
    }
    return payload
  })

  app.addHook('onResponse', async (request, reply) => {
    try {
      const method = request.method
      if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return
      if (reply.statusCode < 200 || reply.statusCode >= 300) return

      const pathname = String(request.url || '').split('?')[0]
      if (!pathname.startsWith('/api/v1/')) return
      if (SKIP.some((re) => re.test(pathname))) return

      const db = request.workspace && request.workspace.db
      if (!db || !tableExists(db, 'auditLogs')) return

      const seg = pathname.replace(/^\/api\/v1\//, '').split('/')
      const resource = seg[0] || ''
      const entity = kebabToCamel(resource)
      const tail = seg[1] || ''
      const body = request.body && typeof request.body === 'object' ? request.body : {}
      const op = operatorOf(db, request.session)

      let action = 'update'
      if (method === 'POST') action = tail === 'batch' ? 'batch' : 'create'
      else if (method === 'DELETE') action = 'delete'
      // 设置是整份配置同步，每次加载都会写一遍；单独标 sync，页面默认折叠，免得淹没业务操作
      if (entity === 'settings') action = 'sync'

      // 批量与事务：id 记父级，条目数写进 after
      let entityId = tail && !['batch', 'transaction', 'upload'].includes(tail) ? tail : ''
      if (!entityId) entityId = String(body.id || '')
      if (!entityId && tail === 'transaction' && Array.isArray(body.operations) && body.operations[0]) {
        entityId = String(body.operations[0].id || body.operations[0].entity && body.operations[0].entity.id || '')
      }
      // 创建类请求没有 id 在 body 里（服务端生成），从响应里取；
      // 多数接口是 { data: {...} }，上传接口直接返回 {...}（无 data 包裹），两种都认
      let resData = null
      const rawPayload = request.__auditPayload || reply.payload
      if (rawPayload) {
        try {
          const payload = typeof rawPayload === 'string' ? JSON.parse(rawPayload) : rawPayload
          const wrapped = payload && payload.data
          if (wrapped && typeof wrapped === 'object') {
            resData = wrapped
          } else if (payload && typeof payload === 'object' && !Array.isArray(payload) && payload.id) {
            resData = payload
          }
          if (resData && !entityId) entityId = String(resData.id || '')
        } catch {
          /* payload 不是 JSON 就算了 */
        }
      }

      let before = null
      let after = null

      if (tail === 'batch' && Array.isArray(body.operations)) {
        const counts = { create: 0, update: 0, delete: 0 }
        for (const o of body.operations) {
          const a = (o && o.action) || 'create'
          if (counts[a] != null) counts[a] += 1
        }
        after = JSON.stringify({ path: pathname, status: reply.statusCode, ip: clientIp(request), ops: counts })
      } else if (method === 'DELETE') {
        const gone = view(db, entity, entityId)
        before = gone ? JSON.stringify(pick(gone, Object.keys(gone))) : null
        after = JSON.stringify({ path: pathname, status: reply.statusCode, ip: clientIp(request) })
      } else if (method === 'POST') {
        let data = summarize(body)
        if (entity === 'blobs') {
          // 上传是 multipart，body 里没有字段，名字/大小只能从响应体拿。
          // 以前拿不到就查 blobs 表最新一条兜底，并发上传会张冠李戴，已去掉：
          // 严格按本次响应里的 id / name 记，取不到就只记一条无名的“上传”痕迹。
          const info = resData && resData.name ? resData : null
          data = info
            ? {
                name: info.name,
                size: info.size,
                mime: info.mime,
                ...(info.deduplicated ? { deduplicated: true } : {}),
              }
            : {}
          if (info && !entityId) entityId = String(info.id || '')
        }
        after = JSON.stringify({
          path: pathname,
          status: reply.statusCode,
          ip: clientIp(request),
          data,
        })
      } else {
        const old = view(db, entity, entityId)
        const keys = Object.keys(summarize(body))
        before = JSON.stringify(pick(old, keys))
        after = JSON.stringify({ path: pathname, status: reply.statusCode, ip: clientIp(request), data: summarize(body) })
      }

      db.prepare(
        'INSERT INTO "auditLogs" (id, entity, "entityId", action, before, after, "operatorId", "operatorName", at) VALUES (?,?,?,?,?,?,?,?,?)',
      ).run(
        `log_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
        entity,
        entityId || '-',
        action,
        before,
        after,
        op.id,
        op.name,
        nowIso(),
      )
    } catch (e) {
      app.log.warn({ err: e && e.message }, '[audit] 留痕写入失败（不影响业务）')
    }
  })

  app.log.info('[audit] 全量操作留痕已启用')
}