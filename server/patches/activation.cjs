'use strict'
/*
 * 激活码发放 / 重置 + 登录审计（P0-D 账号开通闭环 / P0-E 安全基线最小实现）
 * 挂载：boot.cjs 补丁列表末尾加 'patches/activation'
 * 回滚：从 boot.cjs 移除该项并重启；本补丁只写 auth.db，不改业务库结构
 */

const crypto = require('node:crypto')
const path = require('node:path')

const AUTH_DB = process.env.PROJECTOS_AUTH_DB || path.join(process.env.PROJECTOS_DATA_DIR || '/var/lib/projectos', 'auth.db')
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')

module.exports = async function activation(app) {
  const Database = require('/opt/projectos/server/node_modules/better-sqlite3')
  const open = () => {
    const d = new Database(AUTH_DB)
    d.pragma('busy_timeout = 3000')
    return d
  }

  try {
    const d = open()
    d.exec('CREATE TABLE IF NOT EXISTS login_audit (id TEXT PRIMARY KEY, at INTEGER NOT NULL, username TEXT, ip TEXT, ua TEXT, ok INTEGER NOT NULL, reason TEXT)')
    d.exec('CREATE INDEX IF NOT EXISTS idx_login_audit_at ON login_audit (at)')
    d.close()
    app.log.info('[activation] login_audit ready')
  } catch (e) {
    app.log.warn({ err: e.message }, '[activation] audit init failed')
  }

  /* 登录审计：记录成功/失败，保留 30 天 */
  app.addHook('onResponse', async (request, reply) => {
    try {
      if (request.method !== 'POST') return
      if ((request.url || '').split('?')[0] !== '/api/v1/auth/login') return
      const body = request.body && typeof request.body === 'object' ? request.body : {}
      const username = typeof body.username === 'string' ? body.username : ''
      const d = open()
      d.prepare('INSERT INTO login_audit (id, at, username, ip, ua, ok, reason) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        crypto.randomUUID(),
        Date.now(),
        username.slice(0, 64),
        String(request.ip || '').slice(0, 64),
        String(request.headers['user-agent'] || '').slice(0, 200),
        reply.statusCode < 400 ? 1 : 0,
        reply.statusCode < 400 ? 'ok' : 'fail',
      )
      d.prepare('DELETE FROM login_audit WHERE at < ?').run(Date.now() - 30 * 86400000)
      d.close()
    } catch {
      /* 审计失败不影响登录 */
    }
  })


  /* 口令长度兜底：按业务要求放宽到 4 位，不再限制纯数字/常见词 */
  function weakPassword(password, username) {
    const pw = String(password || '')
    if (pw.length < 4) return '密码至少 4 位'
    if (pw.length > 64) return '密码最多 64 位'
    const name = String(username || '').trim().toLowerCase()
    if (name && pw.toLowerCase() === name) return '密码不能和账号名一样'
    return ''
  }

  app.addHook('preHandler', async (request, reply) => {
    if (request.method !== 'POST') return
    const url = (request.url || '').split('?')[0]
    if (url !== '/api/v1/auth/set-password') return
    const body = request.body && typeof request.body === 'object' ? request.body : {}
    const bad = weakPassword(body.password, request.session?.username)
    if (bad) {
      reply.code(400).send({ error: { code: 'WEAK_PASSWORD', message: bad, requestId: request.id } })
    }
  })

  const adminGuard = (request, reply) => {
    if (request.session?.role !== 'admin' || !request.workspace) {
      reply.code(403).send({ error: { code: 'ROLE_FORBIDDEN', message: '只有管理员可以发放激活码', requestId: request.id } })
      return false
    }
    return true
  }

  const ACTIVE_HOURS = 72

  function issueFor(workspaceId, dt, employee, log) {
    const code = crypto.randomBytes(8).toString('base64url')
    const now = Date.now()
    let username = String(employee.name || '').trim() || employee.id
    const exists = dt.prepare('SELECT id, username FROM employee_accounts WHERE workspaceId = ? AND employeeId = ?').get(workspaceId, employee.id)
    const clash = dt.prepare('SELECT id FROM employee_accounts WHERE workspaceId = ? AND username = ? AND employeeId <> ?').get(workspaceId, username, employee.id)
    if (!exists && clash) username = `${username}-${String(employee.id).slice(0, 4)}`
    if (exists) {
      dt.prepare('UPDATE employee_accounts SET passwordVerifier = NULL, activationHash = ?, enabled = 1, updatedAt = ? WHERE id = ?').run(sha(code), now, exists.id)
    } else {
      dt.prepare('INSERT INTO employee_accounts (id, workspaceId, employeeId, username, passwordVerifier, activationHash, enabled, createdAt, updatedAt) VALUES (?, ?, ?, ?, NULL, ?, 1, ?, ?)').run(crypto.randomUUID(), workspaceId, employee.id, username, sha(code), now, now)
    }
    log.info({ employeeId: employee.id }, '[activation] code issued')
    return { employeeId: employee.id, name: employee.name, username: exists ? exists.username : username, code, validHours: ACTIVE_HOURS }
  }

  /* 批量/单个发放：body { employeeId? } 为空则给所有"未激活或没密码"的人各发一个 */
  app.post('/api/v1/auth/accounts/activation', async (request, reply) => {
    if (!adminGuard(request, reply)) return
    const workspaceId = request.workspace.id
    const body = request.body && typeof request.body === 'object' ? request.body : {}
    const employeeId = typeof body.employeeId === 'string' ? body.employeeId.trim() : ''
    const db = request.workspace.db
    const dt = open()
    try {
      let employees
      if (employeeId) {
        const one = db.prepare('SELECT id, name FROM employees WHERE id = ? AND deletedAt IS NULL').get(employeeId)
        if (!one) {
          reply.code(404).send({ error: { code: 'EMPLOYEE_NOT_FOUND', message: '员工不存在', requestId: request.id } })
          return
        }
        employees = [one]
      } else {
        const all = db.prepare('SELECT id, name FROM employees WHERE deletedAt IS NULL ORDER BY createdAt').all()
        const accs = dt.prepare('SELECT employeeId, passwordVerifier FROM employee_accounts WHERE workspaceId = ?').all(workspaceId)
        const map = new Map(accs.map((a) => [a.employeeId, a]))
        employees = all.filter((e) => {
          const a = map.get(e.id)
          return !a || !a.passwordVerifier
        })
      }
      if (!employees.length) return { data: { accounts: [], note: '所有员工都已设置密码，无需发码' } }
      const accounts = employees.map((e) => issueFor(workspaceId, dt, e, request.log))
      return { data: { accounts, note: `激活码 ${ACTIVE_HOURS} 小时内有效，首次登录会被要求设置自己的密码` } }
    } finally {
      dt.close()
    }
  })

  /* 账号概览：谁能登录、谁还没激活 */
  app.get('/api/v1/auth/accounts/activation/status', async (request, reply) => {
    if (!adminGuard(request, reply)) return
    const workspaceId = request.workspace.id
    const employees = request.workspace.db.prepare('SELECT id, name, department, position FROM employees WHERE deletedAt IS NULL ORDER BY createdAt').all()
    const dt = open()
    try {
      const accs = dt.prepare('SELECT employeeId, username, enabled, passwordVerifier, activationHash, updatedAt FROM employee_accounts WHERE workspaceId = ?').all(workspaceId)
      const map = new Map(accs.map((a) => [a.employeeId, a]))
      return {
        data: employees.map((e) => {
          const a = map.get(e.id)
          return {
            employeeId: e.id,
            name: e.name,
            department: e.department,
            position: e.position,
            username: a ? a.username : null,
            enabled: a ? Boolean(a.enabled) : false,
            hasPassword: a ? Boolean(a.passwordVerifier) : false,
            pendingCode: a ? Boolean(a.activationHash) : false,
            updatedAt: a ? a.updatedAt : null,
            state: !a ? 'no-account' : a.passwordVerifier ? 'ready' : 'pending',
          }
        }),
      }
    } finally {
      dt.close()
    }
  })

  /* 登录审计查询（最近 200 条） */
  app.get('/api/v1/auth/login-audit', async (request, reply) => {
    if (!adminGuard(request, reply)) return
    const dt = open()
    try {
      return { data: dt.prepare('SELECT at, username, ip, ok, reason FROM login_audit ORDER BY at DESC LIMIT 200').all().map((r) => ({ at: r.at, username: r.username, ip: r.ip, ok: Boolean(r.ok), reason: r.reason })) }
    } finally {
      dt.close()
    }
  })

  app.log.info('[activation] 激活码 / 登录审计接口已装载')
}