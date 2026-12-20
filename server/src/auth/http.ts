import type { FastifyReply, FastifyRequest } from 'fastify'
import { AuthStore, type Session } from './store.js'
import type { WorkspaceDbContext, WorkspaceStore } from '../db/workspaces.js'
import { resolveWorkerModule, workerAccessFor, workerActionAllowed, type BizAction } from './permissions.js'

declare module 'fastify' {
  interface FastifyRequest { session?: Session }
  interface FastifyRequest { workspace?: WorkspaceDbContext }
}

/**
 * 静态站点请求判定（仅一体化部署生效）
 *
 * 生产用 nginx 时，前端静态文件根本不进 Node，所以这里不需要放行；
 * Windows 一体化部署把前端交给 Node 发，页面 / 资源 / ServiceWorker 都属于
 * 「免登录可读」，否则登录页自己都会被 401 挡住（页面都打不开，谈何登录）。
 *
 * 判定必须收敛在「GET/HEAD + 非 /api + 非 /health」，接口一律不免检。
 */
function isStaticWebRequest(request: FastifyRequest): boolean {
  if (!process.env.PROJECTOS_WEB_DIR) return false
  const pathname = request.url.split('?')[0]
  if (pathname.startsWith('/api/') || pathname === '/health' || pathname.startsWith('/health/')) return false
  return request.method === 'GET' || request.method === 'HEAD'
}

export const SESSION_COOKIE = 'projectos_session'
export const CSRF_HEADER = 'x-projectos-csrf'
export const WORKSPACE_HEADER = 'x-projectos-workspace'

export function readCookie(header: string | undefined, name: string): string | undefined {
  return header?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1)
}

export function installWorkspaceHook(app: { addHook: (name: 'preHandler', hook: (request: FastifyRequest, reply: FastifyReply) => Promise<void>) => void }, store: WorkspaceStore): void {
  app.addHook('preHandler', async (request, reply) => {
    if (isStaticWebRequest(request)) return
    const pathname = request.url.split('?')[0]
    const workspaceFree = new Set([
      '/health',
      '/api/v1/auth/login',
      '/api/v1/auth/session',
      '/api/v1/auth/logout',
      '/api/v1/auth/set-password',
      '/api/v1/workspaces',
    ])
    if (workspaceFree.has(pathname)) return
    const testBypass = process.env.NODE_ENV === 'test' && process.env.PROJECTOS_TEST_AUTH_BYPASS === '1'
    // 匿名业务请求由认证钩子处理，避免缺少工作区头覆盖 AUTH_REQUIRED。
    if (!testBypass && !readCookie(request.headers.cookie, SESSION_COOKIE)) return
    /**
     * 图片用 <img src> 直连时浏览器带不了自定义头（X-ProjectOS-Workspace），
     * 只对 blobs 读取放行 ?ws= 查询参数兜底——工作区 id 不是密钥，
     * 仍要有效会话 + 成员校验才能取到文件。
     */
    const wsQuery = (request.query as { ws?: unknown } | undefined)?.ws
    const wsFromQuery =
      pathname.startsWith('/api/v1/blobs/') && typeof wsQuery === 'string' && wsQuery ? wsQuery : undefined
    const id =
      (request.headers[WORKSPACE_HEADER] as string | undefined) ?? wsFromQuery ?? (testBypass ? 'legacy' : undefined)
    if (!id) {
      // 单工作区部署时为管理员自动选择唯一工作区。这样首次登录或旧版
      // 前端尚未写入 X-ProjectOS-Workspace 时，业务请求仍可正常进入。
      // 员工的固定工作区仍由 installAuthHook 严格校验。
      const onlyWorkspace = store.list()
      if (onlyWorkspace.length === 1 && onlyWorkspace[0]?.status === 'active') {
        try { request.workspace = store.resolve(onlyWorkspace[0].id) } catch { /* fall through */ }
      }
      if (!request.workspace) {
        reply.code(400).send({ error: { code: 'WORKSPACE_REQUIRED', message: '需要选择工作区', requestId: request.id } })
        return
      }
    }
    if (!request.workspace) {
      try {
        request.workspace = store.resolve(id!)
      } catch {
        reply.code(404).send({ error: { code: 'WORKSPACE_NOT_FOUND', message: '工作区不存在', requestId: request.id } })
      }
    }
  })
}

export function installAuthHook(app: { addHook: (name: 'preHandler', hook: (request: FastifyRequest, reply: FastifyReply) => Promise<void>) => void }, store: AuthStore): void {
  app.addHook('preHandler', async (request, reply) => {
    if (process.env.NODE_ENV === 'test' && process.env.PROJECTOS_TEST_AUTH_BYPASS === '1') return
    if (isStaticWebRequest(request)) return
    const pathname = request.url.split('?')[0]
    const publicRoute = pathname === '/health' || pathname === '/api/v1/auth/login'
    if (publicRoute) return
    const token = readCookie(request.headers.cookie, SESSION_COOKIE)
    const session = token ? store.get(token) : null
    if (!session) {
      // 会话无效就顺手把 cookie 清掉：否则 nginx「有 cookie 就放行」的闸门
      // 会一直把已过期的会话放进应用壳，前端只能反复 401 → 反复刷新。
      if (token) reply.header('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`)
      reply.code(401).send({ error: { code: 'AUTH_REQUIRED', message: '需要登录', requestId: request.id } })
      return
    }
    request.session = session
    /**
     * 员工账号可用的「自助」接口：只操作自己的数据，不需要业务模块权限。
     *  - auth/profile、change-password、login-audit/mine：个人信息中心
     *  - blobs：头像与现场照片共用一套存储，员工通过它上传/读取自己的文件
     */
    const SELF_SERVICE = new Set([
      '/api/v1/auth/set-password',
      '/api/v1/auth/session',
      '/api/v1/auth/logout',
      '/api/v1/auth/profile',
      '/api/v1/auth/change-password',
      '/api/v1/auth/login-audit/mine',
    ])
    const isSelfService = SELF_SERVICE.has(pathname) || pathname.startsWith('/api/v1/blobs')
    const workspaceFree = new Set([
      '/health',
      '/api/v1/auth/login',
      '/api/v1/auth/session',
      '/api/v1/auth/logout',
      '/api/v1/auth/set-password',
      '/api/v1/workspaces',
    ])
    if (session.role === 'worker' && !isSelfService && !workspaceFree.has(pathname) && request.workspace?.id !== session.workspaceId) {
      reply.code(403).send({ error: { code: 'WORKSPACE_FORBIDDEN', message: '员工账号仅能访问其所属工作区', requestId: request.id } })
      return
    }
    if (session.role === 'worker' && pathname === '/api/v1/workspaces') {
      reply.code(403).send({ error: { code: 'ROLE_FORBIDDEN', message: '员工账号不能管理或枚举工作区', requestId: request.id } })
      return
    }
    if (session.mustSetPassword && pathname !== '/api/v1/auth/set-password' && pathname !== '/api/v1/auth/session' && pathname !== '/api/v1/auth/logout') {
      reply.code(403).send({ error: { code: 'PASSWORD_SETUP_REQUIRED', message: '请先设置登录密码', requestId: request.id } })
      return
    }
    // 初始弱口令（如 1234）强制改密：除会话查询 / 改密 / 退出 / 自助接口外，一律拒绝访问业务数据
    if (session.weakPassword && !isSelfService && pathname !== '/api/v1/auth/change-password' && pathname !== '/api/v1/auth/session' && pathname !== '/api/v1/auth/logout') {
      reply.code(403).send({ error: { code: 'PASSWORD_CHANGE_REQUIRED', message: '当前密码为初始弱口令，请先修改密码', requestId: request.id } })
      return
    }
    if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
      const origin = request.headers.origin
      const host = request.headers.host
      if (origin && !origin.endsWith(`://${host}`)) {
        reply.code(403).send({ error: { code: 'ORIGIN_FORBIDDEN', message: '来源不被允许', requestId: request.id } })
        return
      }
      if (request.headers[CSRF_HEADER] !== session.csrfToken) {
        reply.code(403).send({ error: { code: 'CSRF_REQUIRED', message: 'CSRF 校验失败', requestId: request.id } })
        return
      }
    }
    if (session.role === 'worker' && !isSelfService && pathname !== '/api/v1/auth/set-password' && pathname !== '/api/v1/auth/session' && pathname !== '/api/v1/auth/logout') {
      if (!request.workspace || request.workspace.id !== session.workspaceId) {
        reply.code(403).send({ error: { code: 'WORKSPACE_FORBIDDEN', message: '员工账号仅能访问其所属工作区', requestId: request.id } })
        return
      }
      const adminOnly = pathname.startsWith('/api/v1/admin/') || pathname.startsWith('/api/v1/migration/') || pathname === '/api/v1/workspaces' || pathname === '/api/v1/auth/accounts' || pathname === '/api/v1/auth/accounts/status' || pathname === '/api/v1/auth/accounts/permissions'
      if (adminOnly) {
        reply.code(403).send({ error: { code: 'ROLE_FORBIDDEN', message: '员工账号无权访问管理功能', requestId: request.id } })
        return
      }
      if (pathname === '/api/v1/transaction' || pathname.endsWith('/batch') || pathname.endsWith('/restore')) {
        reply.code(403).send({ error: { code: 'ROLE_FORBIDDEN', message: '员工账号无权执行批量或恢复操作', requestId: request.id } })
        return
      }
      const module = resolveWorkerModule(pathname)
      const isRead = request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS'
      if (!module || module === 'settings') {
        reply.code(403).send({ error: { code: 'MODULE_VIEW_FORBIDDEN', message: '员工账号无权查看此内容', requestId: request.id } })
        return
      }
      const access = workerAccessFor(session.permissions, module)
      if (isRead) {
        if (access === 'none') {
          reply.code(403).send({ error: { code: 'MODULE_VIEW_FORBIDDEN', message: '员工账号无权查看此内容', requestId: request.id } })
          return
        }
        return
      }
      if (access !== 'edit') {
        reply.code(403).send({ error: { code: 'MODULE_EDIT_FORBIDDEN', message: '员工账号无权编辑此内容', requestId: request.id } })
        return
      }
      /**
       * 动作级权限（95+ 方案 07 / A2）：
       * 有编辑权还要再看具体动作——只让开单的仓管不能作废，
       * 能打印的文员不能导出。没配动作清单的旧账号照旧放行。
       */
      const bizAction = resolveBizAction(request.method, pathname)
      if (!workerActionAllowed(session.permissions, module, bizAction)) {
        reply.code(403).send({
          error: {
            code: 'ACTION_FORBIDDEN',
            message: `员工账号在这个模块没有「${BIZ_ACTION_TEXT[bizAction]}」权限`,
            requestId: request.id,
          },
        })
        return
      }
      const parts = pathname.split('/').filter(Boolean)
      const resource = parts[2]
      const id = parts[3]
      const body = (request.body ?? {}) as Record<string, unknown>
      if (resource === 'tasks') {
        if (request.method !== 'PATCH' || !id || Object.keys(body).some((key) => key !== 'progress')) {
          reply.code(403).send({ error: { code: 'TASK_PROGRESS_ONLY', message: '员工仅可更新任务进度', requestId: request.id } })
          return
        }
        const task = request.workspace!.db.prepare('SELECT ownerId, memberIds, status FROM tasks WHERE id = ? AND deletedAt IS NULL').get(id) as { ownerId: string; memberIds: string; status: string } | undefined
        let members: string[] = []
        try { members = JSON.parse(task?.memberIds ?? '[]') as string[] } catch { members = [] }
        if (!task || (task.ownerId !== session.employeeId && !members.includes(session.employeeId ?? ''))) {
          reply.code(403).send({ error: { code: 'TASK_SCOPE_FORBIDDEN', message: '只能更新分配给自己的任务进度', requestId: request.id } })
          return
        }
        const progress = body.progress
        if (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 100) {
          reply.code(400).send({ error: { code: 'INVALID_TASK_PROGRESS', message: '任务进度必须在 0 到 100 之间', requestId: request.id } })
          return
        }
        body.progress = Math.round(progress)
        body.status = progress >= 100 ? 'done' : task.status === 'done' ? 'doing' : task.status
        body.actualEndDate = progress >= 100
          ? (request.workspace!.db.prepare('SELECT actualEndDate FROM tasks WHERE id = ?').get(id) as { actualEndDate?: string } | undefined)?.actualEndDate || new Date().toISOString().slice(0, 10)
          : ''
      }
      if (resource === 'reports' || resource === 'photos' || resource === 'work-qty') {
        if (request.method === 'POST' && resource === 'reports' && body.employeeId && String(body.employeeId) !== session.employeeId) {
          reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '员工只能提交自己的日报', requestId: request.id } })
          return
        }
        if (request.method === 'POST' && resource === 'reports') body.employeeId = session.employeeId
        if (request.method === 'POST' && resource === 'photos' && body.employeeId && String(body.employeeId) !== session.employeeId) {
          reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '照片上传人必须是当前员工', requestId: request.id } })
          return
        }
        if (request.method === 'POST' && resource === 'photos') body.employeeId = session.employeeId
        if (request.method === 'POST' && resource === 'work-qty' && body.employeeId && String(body.employeeId) !== session.employeeId) {
          reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '施工量填报人必须是当前员工', requestId: request.id } })
          return
        }
        if (request.method === 'POST' && resource === 'work-qty') {
          body.employeeId = session.employeeId
          if (body.reportId) {
            const report = request.workspace!.db.prepare('SELECT employeeId, projectId FROM reports WHERE id = ? AND deletedAt IS NULL').get(String(body.reportId)) as { employeeId?: string; projectId?: string } | undefined
            if (!report || String(report.employeeId ?? '') !== session.employeeId) {
              reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '施工量只能关联自己的日报', requestId: request.id } })
              return
            }
            if (body.projectId !== undefined && String(body.projectId) !== String(report.projectId ?? '')) {
              reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '施工量项目必须与日报一致', requestId: request.id } })
              return
            }
          }
        }
        if (request.method === 'PATCH' && id) {
          const tableName = resource === 'work-qty' ? 'workQty' : resource
          const current = request.workspace!.db.prepare('SELECT * FROM ' + tableName + ' WHERE id = ? AND deletedAt IS NULL').get(id) as Record<string, unknown> | undefined
          if (!current || String(current.employeeId ?? '') !== session.employeeId) {
            reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '员工只能修改自己的数据', requestId: request.id } })
            return
          }
          if (body.employeeId !== undefined && String(body.employeeId) !== session.employeeId) {
            reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '不能变更日报或照片的归属员工', requestId: request.id } })
            return
          }
          if (resource === 'reports' && body.projectId !== undefined && String(body.projectId) !== String(current.projectId ?? '')) {
            reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '员工不能修改日报所属项目', requestId: request.id } })
            return
          }
          if (resource === 'work-qty' && body.reportId !== undefined && String(body.reportId ?? '') !== String(current.reportId ?? '')) {
            reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '施工量关联日报不可修改', requestId: request.id } })
            return
          }
          if (resource === 'work-qty' && body.reportId) {
            const report = request.workspace!.db.prepare('SELECT employeeId, projectId FROM reports WHERE id = ? AND deletedAt IS NULL').get(String(body.reportId)) as { employeeId?: string; projectId?: string } | undefined
            if (!report || String(report.employeeId ?? '') !== session.employeeId) {
              reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '施工量只能关联自己的日报', requestId: request.id } })
              return
            }
            if (body.projectId !== undefined && String(body.projectId) !== String(report.projectId ?? '')) {
              reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '施工量项目必须与日报一致', requestId: request.id } })
              return
            }
          }
          body.employeeId = session.employeeId
        }
      }
      if (resource === 'reports' && request.method === 'DELETE' && id) {
        const report = request.workspace!.db.prepare('SELECT employeeId FROM reports WHERE id = ? AND deletedAt IS NULL').get(id) as { employeeId?: string } | undefined
        if (!report || String(report.employeeId ?? '') !== session.employeeId) {
          reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '员工只能删除自己的日报', requestId: request.id } })
          return
        }
      }
      if (resource === 'work-qty' && request.method === 'DELETE' && id) {
        const row = request.workspace!.db.prepare('SELECT employeeId FROM workQty WHERE id = ? AND deletedAt IS NULL').get(id) as { employeeId?: string } | undefined
        if (!row || String(row.employeeId ?? '') !== session.employeeId) {
          reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '员工只能删除自己的施工量', requestId: request.id } })
          return
        }
      }
      if (resource === 'photos' && request.method === 'DELETE' && id) {
        const photo = request.workspace!.db.prepare('SELECT employeeId FROM photos WHERE id = ? AND deletedAt IS NULL').get(id) as { employeeId?: string } | undefined
        if (!photo || String(photo.employeeId ?? '') !== session.employeeId) {
          reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '员工只能删除自己上传的照片', requestId: request.id } })
          return
        }
      }
      if (resource === 'blobs' && request.method === 'DELETE' && id) {
        const photoOwners = request.workspace!.db.prepare('SELECT DISTINCT employeeId FROM photos WHERE fileId = ? AND deletedAt IS NULL').all(id) as { employeeId?: string }[]
        if (photoOwners.some((photo) => String(photo.employeeId ?? '') !== session.employeeId)) {
          reply.code(403).send({ error: { code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: '员工不能删除其他员工使用的文件', requestId: request.id } })
          return
        }
      }
    }
  })
}


/**
 * 审计日志只追加（P0）。
 *
 * 单独成一个钩子而不是挂在鉴权钩子里：鉴权钩子在测试环境会被
 * PROJECTOS_TEST_AUTH_BYPASS 整体跳过，而「审计不可改」是数据结构层面的约束，
 * 不应该因为有测试后门就失效。
 */
export function installImmutableHook(app: { addHook: (name: 'preHandler', hook: (request: FastifyRequest, reply: FastifyReply) => Promise<void>) => void }): void {
  app.addHook('preHandler', async (request, reply) => {
    const pathname = request.url.split('?')[0]
    if (pathname !== '/api/v1/audit-logs' && !pathname.startsWith('/api/v1/audit-logs/')) return
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return
    reply.code(405).send({
      error: { code: 'AUDIT_IMMUTABLE', message: '审计日志只读：由系统自动记录，不能新增或修改', requestId: request.id },
    })
  })
}

/** 写请求落到哪个业务动作上（按方法 + 路径尾段判断） */
export function resolveBizAction(method: string, pathname: string): BizAction {
  const tail = pathname.split('/').filter(Boolean).pop() ?? ''
  if (tail === 'void') return 'void'
  if (tail === 'restore') return 'unarchive'
  if (tail === 'archive') return 'archive'
  if (method === 'POST') return 'create'
  if (method === 'DELETE') return 'delete'
  return 'update'
}

const BIZ_ACTION_TEXT: Record<BizAction, string> = {
  create: '新增',
  update: '修改',
  void: '作废',
  print: '打印',
  export: '导出',
  delete: '删除',
  archive: '归档',
  unarchive: '解除归档',
}
