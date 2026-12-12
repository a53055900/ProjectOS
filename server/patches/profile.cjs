'use strict'
/**
 * 补丁：个人信息中心
 *
 * 1) GET  /api/v1/auth/profile          当前账号 + 员工档案（手机/工种/备注/头像色）
 * 2) PATCH/api/v1/auth/profile          完善个人信息（员工改自己的；管理员改显示名/电话）
 * 3) POST /api/v1/auth/change-password  修改登录密码（校验当前密码；新密码 ≥4 位）
 * 4) GET  /api/v1/auth/login-audit/mine 我的最近登录记录
 *
 * 管理员口令存在 /etc/projectos/secret.env 的 PROJECTOS_ADMIN_PASSWORD_VERIFIER，
 * 修改时只重写这一行，其余内容与 0600 权限保持不变。
 *
 * 回滚：从 boot.cjs 补丁列表移除 'patches/profile' 后重启；已改过的密码不会回退。
 */

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { scrypt } = require('node:crypto')

const DATA_DIR = process.env.PROJECTOS_DATA_DIR || '/var/lib/projectos'
const AUTH_DB = path.join(DATA_DIR, 'auth.db')
const SECRET_FILE = process.env.PROJECTOS_SECRET_FILE || ''
const ADMIN_PWD_NOTE = '/root/.projectos-admin-password'

const KEY_LENGTH = 64
const COST = 1 << 15
const BLOCK_SIZE = 8
const PARALLELIZATION = 1
const MAX_MEMORY = 64 * 1024 * 1024

const MIN_PASSWORD = 4
const MAX_PASSWORD = 64

/* ---------------- 口令哈希（与 dist/auth/crypto 同参数） ---------------- */
function scryptAsync(password, salt, keylen) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, { N: COST, r: BLOCK_SIZE, p: PARALLELIZATION, maxmem: MAX_MEMORY }, (e, k) =>
      e ? reject(e) : resolve(k),
    )
  })
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16)
  const hash = await scryptAsync(password, salt, KEY_LENGTH)
  return `scrypt$${COST}$${BLOCK_SIZE}$${PARALLELIZATION}$${salt.toString('base64url')}$${hash.toString('base64url')}`
}

async function verifyPassword(password, verifier) {
  const parts = String(verifier || '').split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const cost = Number(parts[1])
  if (!Number.isSafeInteger(cost) || cost < 1 << 14 || cost > 1 << 18) return false
  try {
    const salt = Buffer.from(parts[4], 'base64url')
    const expected = Buffer.from(parts[5], 'base64url')
    if (salt.length !== 16 || expected.length !== KEY_LENGTH) return false
    const actual = await scryptAsync(password, salt, expected.length)
    return crypto.timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

/* ---------------- 密钥文件 ---------------- */
function readSecretMap() {
  if (!SECRET_FILE || !fs.existsSync(SECRET_FILE)) return null
  const map = new Map()
  for (const line of fs.readFileSync(SECRET_FILE, 'utf8').split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const i = t.indexOf('=')
    if (i > 0) map.set(t.slice(0, i), t.slice(i + 1))
  }
  return map
}

function updateAdminVerifier(verifier) {
  const current = fs.readFileSync(SECRET_FILE, 'utf8')
  const lines = current.split(/\r?\n/)
  let hit = false
  const next = lines.map((line) => {
    if (/^\s*PROJECTOS_ADMIN_PASSWORD_VERIFIER\s*=/.test(line)) {
      hit = true
      return 'PROJECTOS_ADMIN_PASSWORD_VERIFIER=' + verifier
    }
    return line
  })
  if (!hit) next.push('PROJECTOS_ADMIN_PASSWORD_VERIFIER=' + verifier)
  const tmp = SECRET_FILE + '.tmp'
  fs.writeFileSync(tmp, next.join('\n'), { mode: 0o600 })
  fs.chmodSync(tmp, 0o600)
  fs.renameSync(tmp, SECRET_FILE)
}

function noteAdminPassword(plain) {
  try {
    fs.writeFileSync(ADMIN_PWD_NOTE, plain + '\n', { mode: 0o600 })
    fs.chmodSync(ADMIN_PWD_NOTE, 0o600)
  } catch {
    /* 运维备注写不进去不影响改密 */
  }
}

/* ---------------- 账号库 ---------------- */
let db = null
function authDb() {
  if (db) return db
  const Database = require('/opt/projectos/server/node_modules/better-sqlite3')
  db = new Database(AUTH_DB)
  db.pragma('busy_timeout = 3000')
  db.exec(`CREATE TABLE IF NOT EXISTS account_profile (
    workspaceId TEXT NOT NULL,
    username TEXT NOT NULL,
    displayName TEXT,
    phone TEXT,
    avatarFileId TEXT,
    updatedAt INTEGER NOT NULL,
    PRIMARY KEY (workspaceId, username)
  )`)
  /* 老库补列：头像（管理员账号档案） */
  try {
    const cols = db.prepare('PRAGMA table_info(account_profile)').all().map((c) => c.name)
    if (!cols.includes('avatarFileId')) db.exec('ALTER TABLE account_profile ADD COLUMN avatarFileId TEXT')
  } catch {
    /* 补列失败不影响读取（下面查询会自动忽略） */
  }
  return db
}

function workspaceKey(request) {
  return request.workspace?.id || 'legacy'
}

function clean(value, max) {
  return String(value ?? '').trim().slice(0, max)
}

function profileRow(request) {
  const session = request.session
  const d = authDb()
  const ws = workspaceKey(request)
  let extra = null
  try {
    extra = d.prepare('SELECT displayName, phone, avatarFileId FROM account_profile WHERE workspaceId = ? AND username = ?').get(ws, session.username)
  } catch {
    extra = null
  }
  return { ws, extra }
}

module.exports = async function profilePatch(app) {
  /* 预建表，失败不影响启动 */
  try {
    authDb()
  } catch (e) {
    app.log.warn({ err: e.message }, '[profile] 账号资料表初始化失败，将在首次请求时重试')
  }

  /* 注册前先查重：内核一旦自带同名路由，直接注册会抛 FST_ERR_DUPLICATED_ROUTE，
     把整个补丁（含登录记录等）一起带崩。这里改为跳过该条并告警，其余路由照常生效。 */
  function register(method, url, handler) {
    try {
      if (app.hasRoute({ method, url })) {
        app.log.warn({ method, url }, '[profile] 内核已提供该路由，补丁跳过以避免重复注册')
        return
      }
    } catch {
      /* hasRoute 不可用时按未注册处理 */
    }
    app[method.toLowerCase()](url, handler)
  }

  function requireSession(request, reply) {
    if (!request.session) {
      reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: '请先登录', requestId: request.id } })
      return false
    }
    return true
  }

  register('GET', '/api/v1/auth/profile', async (request, reply) => {
    if (!requireSession(request, reply)) return
    const session = request.session
    const { ws, extra } = profileRow(request)
    const d = authDb()

    let employee = null
    let account = null
    if (session.role === 'worker' && session.employeeId && request.workspace) {
      try {
        employee = request.workspace.db
          .prepare('SELECT id, name, code, department, position, phone, skill, hireDate, avatarHue, remark, status, avatarFileId, email, emergencyContact, emergencyPhone, certName, certExpiry FROM employees WHERE id = ? AND deletedAt IS NULL')
          .get(session.employeeId) || null
      } catch {
        employee = null
      }
      try {
        account = d.prepare('SELECT username, enabled, passwordVerifier, activationHash, createdAt, updatedAt FROM employee_accounts WHERE workspaceId = ? AND employeeId = ?').get(ws, session.employeeId)
      } catch {
        account = null
      }
    }

    let last = null
    let count30 = 0
    try {
      last = d.prepare("SELECT at, ip, ua FROM login_audit WHERE username = ? AND ok = 1 ORDER BY at DESC LIMIT 1").get(session.username)
      const row = d.prepare('SELECT COUNT(*) AS n FROM login_audit WHERE username = ? AND at > ?').get(session.username, Date.now() - 30 * 86400000)
      count30 = row ? Number(row.n) || 0 : 0
    } catch {
      /* 审计表可能尚未创建 */
    }

    return {
      data: {
        username: session.username,
        role: session.role,
        employeeId: session.employeeId,
        displayName: session.role === 'admin'
          ? (extra?.displayName || session.username)
          : (employee?.name || session.username),
        contactPhone: session.role === 'admin' ? (extra?.phone || '') : (employee?.phone || ''),
        avatarFileId: session.role === 'admin' ? (extra?.avatarFileId || '') : (employee?.avatarFileId || ''),
        employee: employee
          ? {
              id: employee.id,
              name: employee.name,
              code: employee.code || '',
              department: employee.department || '',
              position: employee.position || '',
              phone: employee.phone || '',
              skill: employee.skill || '',
              hireDate: employee.hireDate || '',
              avatarHue: Number(employee.avatarHue) || 0,
              remark: employee.remark || '',
              status: employee.status || 'active',
              avatarFileId: employee.avatarFileId || '',
              email: employee.email || '',
              emergencyContact: employee.emergencyContact || '',
              emergencyPhone: employee.emergencyPhone || '',
              certName: employee.certName || '',
              certExpiry: employee.certExpiry || '',
            }
          : null,
        account: {
          username: session.username,
          hasPassword: Boolean(account ? account.passwordVerifier : session.role === 'admin'),
          needsActivation: Boolean(account?.activationHash),
          enabled: account ? Boolean(account.enabled) : true,
        },
        login: {
          lastAt: last ? last.at : null,
          lastIp: last ? last.ip : '',
          count30,
        },
        passwordRule: { min: MIN_PASSWORD, max: MAX_PASSWORD },
      },
    }
  })

  register('PATCH', '/api/v1/auth/profile', async (request, reply) => {
    if (!requireSession(request, reply)) return
    const session = request.session
    const body = request.body || {}
    const { ws } = profileRow(request)
    const d = authDb()

    const phone = body.phone === undefined ? undefined : clean(body.phone, 32)
    if (phone !== undefined && phone && !/^[0-9+\-\s()]{5,32}$/.test(phone)) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '手机号格式不对', requestId: request.id } }
    }
    const emergencyPhone = body.emergencyPhone === undefined ? undefined : clean(body.emergencyPhone, 32)
    if (emergencyPhone !== undefined && emergencyPhone && !/^[0-9+\-\s()]{5,32}$/.test(emergencyPhone)) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '紧急联系电话格式不对', requestId: request.id } }
    }
    const email = body.email === undefined ? undefined : clean(body.email, 80)
    if (email !== undefined && email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '邮箱格式不对', requestId: request.id } }
    }
    const certExpiry = body.certExpiry === undefined ? undefined : clean(body.certExpiry, 10)
    if (certExpiry !== undefined && certExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(certExpiry)) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '证书有效期格式应为 YYYY-MM-DD', requestId: request.id } }
    }
    /* 头像文件 id：只接受 blob id（由 /api/v1/blobs/upload 生成） */
    let avatarFileId = body.avatarFileId === undefined ? undefined : clean(body.avatarFileId, 64)
    if (avatarFileId !== undefined && avatarFileId && !/^[A-Za-z0-9_-]{4,64}$/.test(avatarFileId)) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '头像文件标识不合法', requestId: request.id } }
    }

    if (session.role === 'admin') {
      const displayName = body.displayName === undefined ? undefined : clean(body.displayName, 24)
      if (displayName !== undefined && !displayName) {
        reply.code(400)
        return { error: { code: 'VALIDATION_FAILED', message: '显示名不能为空', requestId: request.id } }
      }
      const row = d.prepare('SELECT displayName, phone, avatarFileId FROM account_profile WHERE workspaceId = ? AND username = ?').get(ws, session.username)
      const nextName = displayName !== undefined ? displayName : (row?.displayName || '')
      const nextPhone = phone !== undefined ? phone : (row?.phone || '')
      const nextAvatar = avatarFileId !== undefined ? avatarFileId : (row?.avatarFileId || '')
      d.prepare('INSERT INTO account_profile (workspaceId, username, displayName, phone, avatarFileId, updatedAt) VALUES (?,?,?,?,?,?) ' +
        'ON CONFLICT(workspaceId, username) DO UPDATE SET displayName = excluded.displayName, phone = excluded.phone, ' +
        'avatarFileId = excluded.avatarFileId, updatedAt = excluded.updatedAt')
        .run(ws, session.username, nextName, nextPhone, nextAvatar, Date.now())
      return { data: { displayName: nextName || session.username, phone: nextPhone, avatarFileId: nextAvatar } }
    }

    if (!session.employeeId || !request.workspace) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '当前账号没有员工档案', requestId: request.id } }
    }
    const row = request.workspace.db
      .prepare('SELECT id, phone, skill, remark, avatarHue, avatarFileId, email, emergencyContact, emergencyPhone, certName, certExpiry FROM employees WHERE id = ? AND deletedAt IS NULL')
      .get(session.employeeId)
    if (!row) {
      reply.code(404)
      return { error: { code: 'EMPLOYEE_NOT_FOUND', message: '员工档案不存在，请联系管理员', requestId: request.id } }
    }
    const nextPhone = phone !== undefined ? phone : (row.phone || '')
    const skill = body.skill === undefined ? (row.skill || '') : clean(body.skill, 40)
    const remark = body.remark === undefined ? (row.remark || '') : clean(body.remark, 200)
    const nextEmail = email !== undefined ? email : (row.email || '')
    const emergencyContact = body.emergencyContact === undefined ? (row.emergencyContact || '') : clean(body.emergencyContact, 40)
    const nextEmergencyPhone = emergencyPhone !== undefined ? emergencyPhone : (row.emergencyPhone || '')
    const certName = body.certName === undefined ? (row.certName || '') : clean(body.certName, 40)
    const nextCertExpiry = certExpiry !== undefined ? certExpiry : (row.certExpiry || '')
    const nextAvatar = avatarFileId !== undefined ? avatarFileId : (row.avatarFileId || '')
    let hue = row.avatarHue === null || row.avatarHue === undefined ? 210 : Number(row.avatarHue)
    if (body.avatarHue !== undefined) {
      const n = Number(body.avatarHue)
      if (Number.isFinite(n) && n >= 0 && n <= 360) hue = Math.round(n)
    }
    request.workspace.db
      .prepare('UPDATE employees SET phone = ?, skill = ?, remark = ?, avatarHue = ?, avatarFileId = ?, email = ?, ' +
        'emergencyContact = ?, emergencyPhone = ?, certName = ?, certExpiry = ?, updatedAt = ? WHERE id = ?')
      .run(nextPhone, skill, remark, hue, nextAvatar, nextEmail, emergencyContact, nextEmergencyPhone, certName, nextCertExpiry, Date.now(), session.employeeId)
    return {
      data: {
        phone: nextPhone,
        skill,
        remark,
        avatarHue: hue,
        avatarFileId: nextAvatar,
        email: nextEmail,
        emergencyContact,
        emergencyPhone: nextEmergencyPhone,
        certName,
        certExpiry: nextCertExpiry,
      },
    }
  })

  // 改密路由已由 server/src/routes/auth.ts 提供（含密码强度校验与会话吊销），
  // 此处不再重复注册，避免 Fastify 'Method POST already declared' 导致本补丁整体装载失败。

  register('GET', '/api/v1/auth/login-audit/mine', async (request, reply) => {
    if (!requireSession(request, reply)) return
    const limit = Math.min(Math.max(Number((request.query || {}).limit) || 8, 1), 30)
    try {
      const rows = authDb()
        .prepare('SELECT at, ip, ua, ok FROM login_audit WHERE username = ? ORDER BY at DESC LIMIT ?')
        .all(request.session.username, limit)
      return { data: rows.map((r) => ({ at: r.at, ip: r.ip || '', ua: r.ua || '', ok: Boolean(r.ok) })) }
    } catch {
      return { data: [] }
    }
  })

  app.log.info('[profile] 个人信息中心已装载（改密最少 ' + MIN_PASSWORD + ' 位）')
}
