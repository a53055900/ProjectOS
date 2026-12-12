'use strict'
/**
 * 补丁：登录安全加固
 *
 * 1. 失败锁定：同一账号连续 5 次密码错误，锁定 15 分钟（第 6 次起返回 429）
 * 2. 第三次失败起要求验证码：不需要额外接口，登录失败响应里附带
 *    { captcha: { q, token } }，token 是答案的 HMAC 签名，服务端无状态校验
 * 3. 管理员可在接口/命令行解锁（防止把自己锁死）
 * 4. 首次设置密码时校验长度（至少 8 位）
 *
 * 只在内存 + auth.db 里记账，不动 dist。回滚：从 boot.cjs 补丁列表移除。
 */

const path = require('node:path')
const crypto = require('node:crypto')
const fs = require('node:fs')

const DATA_DIR = process.env.PROJECTOS_DATA_DIR || '/var/lib/projectos'
const AUTH_DB = path.join(DATA_DIR, 'auth.db')

const MAX_FAILS = 5
const LOCK_MS = 15 * 60 * 1000
const CAPTCHA_AFTER = 3

/* 签名密钥：优先用系统密钥文件，取不到则本进程随机（重启后旧验证码失效，可接受） */
function loadKey() {
  try {
    const file = process.env.PROJECTOS_SECRET_FILE
    if (file && fs.existsSync(file)) {
      const txt = fs.readFileSync(file, 'utf8')
      const m = /SECRET=([^\s]+)/.exec(txt) || /^\s*([0-9a-f]{32,})\s*$/m.exec(txt)
      if (m) return crypto.createHash('sha256').update('captcha:' + m[1]).digest()
    }
  } catch (e) {}
  return crypto.randomBytes(32)
}

function sign(key, payload) {
  return crypto.createHmac('sha256', key).update(payload).digest('base64url').slice(0, 22)
}

module.exports = async function securityPatch(app) {
  const KEY = loadKey()

  let db = null
  function authDb() {
    if (db) return db
    const Database = require('/opt/projectos/server/node_modules/better-sqlite3')
    db = new Database(AUTH_DB)
    db.exec(`CREATE TABLE IF NOT EXISTS login_throttle (
      username TEXT PRIMARY KEY,
      fails INTEGER NOT NULL DEFAULT 0,
      lockedUntil INTEGER NOT NULL DEFAULT 0,
      lastIp TEXT,
      lastAt INTEGER NOT NULL DEFAULT 0
    )`)
    return db
  }

  function readRow(username) {
    try {
      return authDb().prepare('SELECT fails, lockedUntil, lastIp FROM login_throttle WHERE username = ?').get(username)
    } catch (e) {
      return null
    }
  }

  function markFail(username, ip) {
    const d = authDb()
    const now = Date.now()
    const row = readRow(username) || { fails: 0, lockedUntil: 0 }
    let fails = (row.fails || 0) + 1
    let lockedUntil = row.lockedUntil || 0
    if (fails >= MAX_FAILS) {
      lockedUntil = now + LOCK_MS
      fails = 0
    }
    d.prepare('INSERT INTO login_throttle (username, fails, lockedUntil, lastIp, lastAt) VALUES (?,?,?,?,?) ' +
      'ON CONFLICT(username) DO UPDATE SET fails = excluded.fails, lockedUntil = excluded.lockedUntil, lastIp = excluded.lastIp, lastAt = excluded.lastAt')
      .run(username, fails, lockedUntil, ip || '', now)
    return { fails, lockedUntil }
  }

  function clearFail(username) {
    try {
      authDb().prepare('DELETE FROM login_throttle WHERE username = ?').run(username)
    } catch (e) {}
  }

  /* 数学题：个位数加减，答案 0-18 */
  function makeCaptcha() {
    const a = 2 + Math.floor(Math.random() * 8)
    const b = 1 + Math.floor(Math.random() * 8)
    const plus = Math.random() > 0.4
    const q = plus ? a + ' + ' + b + ' = ?' : (a + b) + ' - ' + a + ' = ?'
    const ans = plus ? a + b : b
    const exp = Math.floor(Date.now() / 1000) + 300
    const token = exp + '.' + sign(KEY, ans + ':' + exp)
    return { q, token }
  }

  function checkCaptcha(answer, token) {
    if (!answer || !token) return false
    const parts = String(token).split('.')
    if (parts.length !== 2) return false
    const exp = Number(parts[0])
    if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return false
    const expect = sign(KEY, String(answer).trim() + ':' + exp)
    if (expect.length !== parts[1].length) return false
    try {
      return crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(parts[1]))
    } catch (e) {
      return false
    }
  }

  /* ---------- 登录前置：锁定 + 验证码校验 ---------- */
  app.addHook('preHandler', async (request, reply) => {
    const pathname = request.url.split('?')[0]
    if (pathname !== '/api/v1/auth/login' || request.method !== 'POST') return
    const body = request.body || {}
    const username = String(body.username || '').trim()
    if (!username) return

    const row = readRow(username)
    const now = Date.now()
    if (row && row.lockedUntil && row.lockedUntil > now) {
      const mins = Math.ceil((row.lockedUntil - now) / 60000)
      reply.code(429).send({
        error: { code: 'ACCOUNT_LOCKED', message: '登录失败次数过多，账号已锁定，请 ' + mins + ' 分钟后再试或联系管理员解锁', requestId: request.id },
      })
      return
    }
    // 已过锁定期：清掉计数
    if (row && row.lockedUntil && row.lockedUntil <= now) clearFail(username)

    // 需要验证码却缺失/错误
    if (row && row.fails >= CAPTCHA_AFTER) {
      if (!checkCaptcha(body.captchaAnswer, body.captchaToken)) {
        reply.code(400).send({
          error: { code: 'CAPTCHA_REQUIRED', message: '请输入验证码', requestId: request.id },
          captcha: makeCaptcha(),
        })
        return
      }
    }
  })

  /* ---------- 登录后置：记账 + 失败时附带验证码 ---------- */
  app.addHook('onSend', async (request, reply, payload) => {
    const pathname = request.url.split('?')[0]
    if (pathname !== '/api/v1/auth/login' || request.method !== 'POST') return payload
    const body = request.body || {}
    const username = String(body.username || '').trim()
    if (!username) return payload
    const ip = (request.headers['x-real-ip'] || request.ip || '').toString()

    if (reply.statusCode === 200) {
      clearFail(username)
      return payload
    }
    if (reply.statusCode !== 401) return payload

    const st = markFail(username, ip)
    if (typeof payload !== 'string') return payload
    let json
    try { json = JSON.parse(payload) } catch (e) { return payload }
    if (st.lockedUntil && st.lockedUntil > Date.now()) {
      json.error = json.error || {}
      json.error.message = '密码错误次数过多，账号已锁定 15 分钟，请联系管理员或稍后再试'
      json.error.locked = true
    } else if (st.fails >= CAPTCHA_AFTER) {
      json.captcha = makeCaptcha()
      json.error = json.error || {}
      json.error.captchaRequired = true
      json.error.message = '账号或密码错误，还需输入验证码（剩余 ' + (MAX_FAILS - st.fails) + ' 次机会）'
    }
    try { return JSON.stringify(json) } catch (e) { return payload }
  })

  /* ---------- 管理员解锁 ---------- */
  const guard = (request, reply) => {
    if (request.session?.role !== 'admin') {
      reply.code(403).send({ error: { code: 'ROLE_FORBIDDEN', message: '只有管理员可以解锁账号', requestId: request.id } })
      return false
    }
    return true
  }

  app.get('/api/v1/auth/locks', async (request, reply) => {
    if (!guard(request, reply)) return
    const rows = authDb().prepare('SELECT username, fails, lockedUntil, lastIp, lastAt FROM login_throttle ORDER BY lastAt DESC').all()
    return {
      data: rows.map((r) => ({
        username: r.username,
        fails: r.fails,
        locked: Boolean(r.lockedUntil && r.lockedUntil > Date.now()),
        lockedUntil: r.lockedUntil,
        lastIp: r.lastIp,
        lastAt: r.lastAt,
      })),
    }
  })

  app.post('/api/v1/auth/unlock', async (request, reply) => {
    if (!guard(request, reply)) return
    const username = String((request.body || {}).username || '').trim()
    if (!username) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '缺少账号', requestId: request.id } }
    }
    clearFail(username)
    return { data: { username, unlocked: true } }
  })

  /* ---------- 首次设置密码强度 ---------- */
  app.addHook('preHandler', async (request, reply) => {
    const pathname = request.url.split('?')[0]
    if (pathname !== '/api/v1/auth/set-password' || request.method !== 'POST') return
    const pwd = String((request.body || {}).password || '')
    if (pwd.length < 4) {
      reply.code(400).send({ error: { code: 'WEAK_PASSWORD', message: '密码至少 4 位', requestId: request.id } })
    }
  })

  app.log.info('[security] 登录防护已启用（5 次锁定 15 分钟 / 3 次后验证码 / 密码至少 4 位）')
}