import type { FastifyInstance } from 'fastify'
import crypto from 'node:crypto'
import { hashPassword, verifyPassword, hashSessionToken } from '../auth/crypto.js'
import { AuthStore } from '../auth/store.js'
import { readCookie, SESSION_COOKIE } from '../auth/http.js'
import { loadAdminConfig, resolveSecretFilePath } from '../auth/config.js'
import { passwordProblem, writeAdminVerifier } from '../auth/passwordPolicy.js'
import { normalizeWorkerAccess, type WorkerAccess } from '../auth/permissions.js'

function sessionCookie(token: string): string {
  return SESSION_COOKIE + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800'
}

/** 初始弱口令清单：命中即要求登录后立即改密（后端同时拦截业务接口） */
const WEAK_PASSWORDS = new Set(['1234', '123456', '12345678', 'password', 'admin', '111111', '000000', '888888', '666666', 'abc123'])
function isWeakPassword(password: string): boolean {
  return WEAK_PASSWORDS.has(password.trim().toLowerCase())
}

function publicSession(session: { username: string; csrfToken: string; role: string; employeeId: string | null; workspaceId: string | null; mustSetPassword: boolean; weakPassword?: boolean; permissions?: WorkerAccess | null }) {
  return { username: session.username, csrfToken: session.csrfToken, role: session.role, employeeId: session.employeeId, workspaceId: session.workspaceId, mustSetPassword: session.mustSetPassword, weakPassword: Boolean(session.weakPassword), permissions: session.permissions ?? null }
}

export async function registerAuthRoutes(app: FastifyInstance, store: AuthStore): Promise<void> {
  app.post<{ Body: { username?: string; password?: string } }>('/api/v1/auth/login', async (request, reply) => {
    const username = String(request.body?.username ?? '').trim()
    const password = String(request.body?.password ?? '')

    // 登录防爆破（失败锁定 + 第 3 次起验证码 + IP 频率）由 patches/security.cjs
    // 在 preHandler / onSend 里统一处理，这里不再重复计数，避免两套阈值打架。
    const config = loadAdminConfig()
    if (config?.username === username && config.passwordVerifier && await verifyPassword(password, config.passwordVerifier)) {
      const created = store.create(username, { role: 'admin', weakPassword: isWeakPassword(password) })
      reply.header('Set-Cookie', sessionCookie(created.token))
      return { data: publicSession(created.session) }
    }
    const account = store.employeeAccount(username)
    const activation = Boolean(account?.activationHash && hashSessionToken(password) === account.activationHash)
    const validPassword = Boolean(account?.passwordVerifier && await verifyPassword(password, account.passwordVerifier))
    if (!account || (!activation && !validPassword)) {
      request.log.warn({ username, ip: request.ip }, 'login failed: invalid credentials')
      reply.code(401)
      return {
        error: { code: 'INVALID_CREDENTIALS', message: '用户名或密码错误', requestId: request.id },
      }
    }
    const created = store.create(username, { role: 'worker', employeeId: account.employeeId, workspaceId: account.workspaceId, mustSetPassword: activation || !account.passwordVerifier, weakPassword: !activation && isWeakPassword(password), permissions: account.permissions })
    reply.header('Set-Cookie', sessionCookie(created.token))
    return { data: publicSession(created.session) }
  })

  app.post<{ Body: { password?: string } }>('/api/v1/auth/set-password', async (request, reply) => {
    const session = request.session
    if (!session || session.role !== 'worker' || !session.employeeId || !session.workspaceId || !session.mustSetPassword) {
      reply.code(400)
      return { error: { code: 'PASSWORD_SETUP_NOT_REQUIRED', message: '当前会话无需首次设置密码', requestId: request.id } }
    }
    const password = String(request.body?.password ?? '')
    if (!password) {
      reply.code(400)
      return { error: { code: 'PASSWORD_REQUIRED', message: '密码不能为空', requestId: request.id } }
    }
    const account = store.employeeAccountForEmployee(session.workspaceId, session.employeeId)
    if (!account) {
      reply.code(404)
      return { error: { code: 'ACCOUNT_NOT_FOUND', message: '员工账号不存在', requestId: request.id } }
    }
    store.completeEmployeeActivation(account.id, await hashPassword(password))
    const oldToken = readCookie(request.headers.cookie, SESSION_COOKIE)
    if (oldToken) store.revoke(oldToken)
    const created = store.create(session.username, { role: 'worker', employeeId: session.employeeId, workspaceId: session.workspaceId, permissions: account.permissions })
    reply.header('Set-Cookie', sessionCookie(created.token))
    return { data: publicSession(created.session) }
  })

  /**
   * 修改密码（管理员与员工通用）
   * - 必须已登录且提供当前密码（防会话被劫持后直接改密锁人）
   * - 管理员：新 verifier 写回 secret 文件（0600），改完强制重新登录
   * - 员工：写 auth 库 employee_accounts，改完强制重新登录
   */
  app.post<{ Body: { currentPassword?: string; newPassword?: string } }>(
    '/api/v1/auth/change-password',
    async (request, reply) => {
      const session = request.session
      if (!session) {
        reply.code(401)
        return { error: { code: 'UNAUTHENTICATED', message: '请先登录', requestId: request.id } }
      }
      const currentPassword = String(request.body?.currentPassword ?? '')
      const newPassword = String(request.body?.newPassword ?? '')
      // 口令规则与前端 src/utils/passwordPolicy.ts、GET /auth/profile 的 passwordRule 保持一致：
      // 8–64 位且字母数字混合，不强制大写/符号（现场工人用手机改密）；拦常见弱口令与「等于账号名」。
      const weak = passwordProblem(newPassword, session.username)
      if (weak) {
        reply.code(400)
        return { error: { code: 'PASSWORD_TOO_WEAK', message: weak, requestId: request.id } }
      }
      if (currentPassword && currentPassword === newPassword) {
        reply.code(400)
        return { error: { code: 'PASSWORD_UNCHANGED', message: '新密码不能与当前密码相同', requestId: request.id } }
      }
      const verifier = await hashPassword(newPassword)
      const oldToken = readCookie(request.headers.cookie, SESSION_COOKIE)

      if (session.role === 'admin') {
        const config = loadAdminConfig()
        if (!config || !(await verifyPassword(currentPassword, config.passwordVerifier))) {
          reply.code(400)
          return { error: { code: 'CURRENT_PASSWORD_INVALID', message: '当前密码不正确', requestId: request.id } }
        }
        const file = resolveSecretFilePath()
        if (!file) {
          reply.code(400)
          return {
            error: {
              code: 'PASSWORD_CHANGE_UNAVAILABLE',
              message: '管理员密码由环境变量托管，请在服务器上修改 PROJECTOS_ADMIN_PASSWORD_VERIFIER',
              requestId: request.id,
            },
          }
        }
        writeAdminVerifier(file, verifier)
      } else {
        if (!session.workspaceId || !session.employeeId) {
          reply.code(400)
          return { error: { code: 'ACCOUNT_NOT_FOUND', message: '账号信息不完整', requestId: request.id } }
        }
        const account = store.employeeAccountForEmployee(session.workspaceId, session.employeeId)
        if (!account?.passwordVerifier || !(await verifyPassword(currentPassword, account.passwordVerifier))) {
          reply.code(400)
          return { error: { code: 'CURRENT_PASSWORD_INVALID', message: '当前密码不正确', requestId: request.id } }
        }
        store.completeEmployeeActivation(account.id, verifier)
      }

      // 密码已变：吊销旧会话，让用户用新密码重新登录
      if (oldToken) store.revoke(oldToken)
      reply.header('Set-Cookie', SESSION_COOKIE + '=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0')
      return { data: { changed: true } }
    },
  )

  app.get('/api/v1/auth/session', async (request, reply) => {
    if (!request.session) {
      // 同上：无效会话直接清 cookie，保证下一次导航必然落到登录页而不是死循环
      if (readCookie(request.headers.cookie, SESSION_COOKIE)) {
        reply.header('Set-Cookie', SESSION_COOKIE + '=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0')
      }
      reply.code(401)
      return { error: { code: 'AUTH_REQUIRED', message: '需要登录', requestId: request.id } }
    }
    return { data: publicSession(request.session) }
  })

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const token = readCookie(request.headers.cookie, SESSION_COOKIE)
    if (token) store.revoke(token)
    reply.header('Set-Cookie', SESSION_COOKIE + '=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0')
    return { data: { loggedOut: true } }
  })

  app.post<{ Body: { employeeId?: string } }>('/api/v1/auth/accounts', async (request, reply) => {
    if (request.session?.role !== 'admin' || !request.workspace) {
      reply.code(403)
      return { error: { code: 'ROLE_FORBIDDEN', message: '只有管理员可以管理员工账号', requestId: request.id } }
    }
    const employeeId = String(request.body?.employeeId ?? '')
    const employee = request.workspace.db.prepare('SELECT id, name FROM employees WHERE id = ? AND deletedAt IS NULL').get(employeeId) as { id: string; name: string } | undefined
    if (!employee) {
      reply.code(404)
      return { error: { code: 'EMPLOYEE_NOT_FOUND', message: '员工不存在', requestId: request.id } }
    }
    const username = employee.name.trim()
    if (!username) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '员工姓名不能为空', requestId: request.id } }
    }
    const adminUsername = (loadAdminConfig()?.username ?? 'admin').trim()
    if (username.toLowerCase() === adminUsername.toLowerCase() || username.toLowerCase() === 'admin') {
      reply.code(409)
      return { error: { code: 'DUPLICATE_USERNAME', message: '员工姓名不能使用管理员登录名', requestId: request.id } }
    }
    if (store.employeeUsernameConflict(username, request.workspace.id, employeeId)) {
      reply.code(409)
      return { error: { code: 'DUPLICATE_USERNAME', message: '员工姓名已被其他工作区账号使用', requestId: request.id } }
    }
    const activationCode = crypto.randomBytes(8).toString('base64url')
    try {
      store.createEmployeeAccount(request.workspace.id, employeeId, username, activationCode)
    } catch {
      reply.code(409)
      return { error: { code: 'DUPLICATE_USERNAME', message: '员工姓名已被其他账号使用', requestId: request.id } }
    }
    reply.code(201)
    return { data: { employeeId, username, activationCode, mustSetPassword: true } }
  })

  app.get('/api/v1/auth/accounts', async (request, reply) => {
    if (request.session?.role !== 'admin' || !request.workspace) {
      reply.code(403)
      return { error: { code: 'ROLE_FORBIDDEN', message: '只有管理员可以查看员工账号', requestId: request.id } }
    }
    const data = store.listEmployeeAccounts(request.workspace.id).map((account) => ({ employeeId: account.employeeId, username: account.username, enabled: Boolean(account.enabled), hasPassword: Boolean(account.passwordVerifier), needsActivation: Boolean(account.activationHash), permissions: account.permissions }))
    return { data }
  })

  app.post<{ Body: { employeeId?: string; view?: string[]; edit?: string[]; actions?: Record<string, string[]>; reason?: string } }>('/api/v1/auth/accounts/permissions', async (request, reply) => {
    if (request.session?.role !== 'admin' || !request.workspace) {
      reply.code(403)
      return { error: { code: 'ROLE_FORBIDDEN', message: '只有管理员可以配置员工权限', requestId: request.id } }
    }
    const employeeId = String(request.body?.employeeId ?? '')
    const permissions = normalizeWorkerAccess(request.body)
    if (!employeeId || !permissions) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '员工编号与 view/edit 权限列表均不能为空', requestId: request.id } }
    }
    const account = store.employeeAccountForEmployee(request.workspace.id, employeeId)
    if (!account) {
      reply.code(404)
      return { error: { code: 'ACCOUNT_NOT_FOUND', message: '员工账号不存在，请先生成登录账号', requestId: request.id } }
    }
    const before = account.permissions ?? null
    store.setEmployeeAccountPermissions(request.workspace.id, employeeId, permissions)
    // A3 授权留痕：谁、何时、把谁的权限从什么改成了什么、理由是什么，一次不落
    let audited = false
    try {
      const db = (request.workspace as unknown as { db?: { prepare: (sql: string) => { run: (...args: unknown[]) => unknown } } }).db
      if (!db) throw new Error('workspace db unavailable')
      const reason = String(request.body?.reason ?? '').slice(0, 200)
      db.prepare('INSERT INTO "auditLogs" (id, entity, "entityId", action, before, after, "operatorId", "operatorName", at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(
          `al_${crypto.randomUUID()}`,
          'employeePermission',
          employeeId,
          'grant',
          JSON.stringify(before ?? {}),
          JSON.stringify({ ...permissions, reason }),
          request.session.username,
          request.session.username,
          new Date().toISOString(),
        )
      audited = true
    } catch (error) {
      // 审计写失败不影响授权本身，但必须留痕到服务日志，避免“改了没记录”没人知道
      request.log?.error?.({ err: String(error) }, 'permission audit log failed')
    }
    return { data: { employeeId, view: permissions.view, edit: permissions.edit, actions: permissions.actions ?? null, audited } }
  })

  app.post<{ Body: { employeeId?: string; enabled?: boolean } }>('/api/v1/auth/accounts/status', async (request, reply) => {
    if (request.session?.role !== 'admin' || !request.workspace) {
      reply.code(403)
      return { error: { code: 'ROLE_FORBIDDEN', message: '只有管理员可以停用员工账号', requestId: request.id } }
    }
    const employeeId = String(request.body?.employeeId ?? '')
    if (!employeeId) {
      reply.code(400)
      return { error: { code: 'VALIDATION_FAILED', message: '缺少员工编号', requestId: request.id } }
    }
    const enabled = request.body?.enabled !== false
    store.setEmployeeAccountEnabled(request.workspace.id, employeeId, enabled)
    try {
      const db = (request.workspace as unknown as { db?: { prepare: (sql: string) => { run: (...args: unknown[]) => unknown } } }).db
      db?.prepare('INSERT INTO "auditLogs" (id, entity, "entityId", action, before, after, "operatorId", "operatorName", at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(
          `al_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
          'employeeAccount',
          employeeId,
          enabled ? 'enable' : 'disable',
          '',
          JSON.stringify({ enabled }),
          request.session.username,
          request.session.username,
          new Date().toISOString(),
        )
    } catch (error) {
      request.log?.warn?.({ err: String(error) }, 'account status audit log failed')
    }
    return { data: { employeeId, enabled } }
  })
}
