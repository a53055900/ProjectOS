import { API_BASE, setRemoteSession, setRemoteWorkspace } from './remote'

export type ServerRole = 'admin' | 'worker'

/** 动作级权限：模块 → 允许的动作（未配置的模块等价于允许全部动作） */
export type WorkerActions = Record<string, string[]>
export type WorkerPermissions = { view: string[]; edit: string[]; actions?: WorkerActions }

function parseActions(input: unknown): WorkerActions | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  const out: WorkerActions = {}
  for (const [module, value] of Object.entries(input as Record<string, unknown>)) {
    if (Array.isArray(value)) out[module] = value.map(String)
  }
  return Object.keys(out).length ? out : undefined
}

export interface ServerSession {
  username: string
  csrfToken: string
  role: ServerRole
  employeeId: string | null
  workspaceId: string | null
  mustSetPassword: boolean
  /** 登录使用了初始弱口令，业务接口会被后端拒绝，必须先在弹窗里改密 */
  weakPassword: boolean
  permissions: WorkerPermissions | null
}

export interface ServerWorkspace { id: string; name: string; status?: string }
export interface EmployeeAccount {
  employeeId: string
  username: string
  enabled: boolean
  hasPassword: boolean
  needsActivation: boolean
  permissions: WorkerPermissions | null
}

const SESSION_KEY = 'projectos.server.session'
const CSRF_KEY = 'projectos.server.csrf'
const WORKSPACE_KEY = 'projectos.server.workspace'

export function getStoredServerSession(): ServerSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<ServerSession>
    if (parsed.role !== 'admin' && parsed.role !== 'worker') return null
    return {
      username: String(parsed.username ?? ''),
      csrfToken: String(parsed.csrfToken ?? ''),
      role: parsed.role,
      employeeId: parsed.employeeId ? String(parsed.employeeId) : null,
      workspaceId: parsed.workspaceId ? String(parsed.workspaceId) : null,
      mustSetPassword: Boolean(parsed.mustSetPassword),
      weakPassword: Boolean(parsed.weakPassword),
      permissions: parsed.permissions && typeof parsed.permissions === 'object'
        ? {
            view: Array.isArray(parsed.permissions.view) ? parsed.permissions.view.map(String) : [],
            edit: Array.isArray(parsed.permissions.edit) ? parsed.permissions.edit.map(String) : [],
            actions: parseActions((parsed.permissions as WorkerPermissions).actions),
          }
        : null,
    }
  } catch { return null }
}

export function isServerWorker(): boolean {
  return getStoredServerSession()?.role === 'worker'
}

function saveSession(session: ServerSession): void {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session))
  sessionStorage.setItem(CSRF_KEY, session.csrfToken)
  setRemoteSession(session.csrfToken)
}

function clearSessionStorage(): void {
  sessionStorage.removeItem(SESSION_KEY)
  sessionStorage.removeItem(CSRF_KEY)
  sessionStorage.removeItem(WORKSPACE_KEY)
}

function parseSession(body: unknown): ServerSession {
  const data = (body as { data?: Partial<ServerSession> }).data
  if (!data?.csrfToken) throw new Error('服务器返回的登录身份无效')
  const role = data.role === 'worker' ? 'worker' : 'admin'
  return {
    username: String(data.username ?? ''),
    csrfToken: data.csrfToken,
    role,
    employeeId: data.employeeId ? String(data.employeeId) : null,
    workspaceId: data.workspaceId ? String(data.workspaceId) : null,
    mustSetPassword: Boolean(data.mustSetPassword),
    weakPassword: Boolean(data.weakPassword),
    permissions: data.permissions && typeof data.permissions === 'object'
      ? {
          view: Array.isArray(data.permissions.view) ? data.permissions.view.map(String) : [],
          edit: Array.isArray(data.permissions.edit) ? data.permissions.edit.map(String) : [],
          actions: parseActions((data.permissions as WorkerPermissions).actions),
        }
      : null,
  }
}

/** 服务端第 3 次密码错误后要求的图形验证码：题目 + 签名 token（必须原样回传） */
export type LoginCaptcha = { q: string; token: string }

/**
 * 需要验证码时抛这个，而不是普通 Error。
 * 服务端从第 3 次失败起一律返回 400 CAPTCHA_REQUIRED，前端若不把题目显示出来、
 * 不把答案回传，账号就再也登不进去——所以这个错误必须被登录页单独识别。
 */
export class CaptchaRequiredError extends Error {
  captcha: LoginCaptcha
  constructor(message: string, captcha: LoginCaptcha) {
    super(message)
    this.name = 'CaptchaRequiredError'
    this.captcha = captcha
  }
}

export async function loginToServer(
  username: string,
  password: string,
  captcha?: { answer: string; token: string },
): Promise<ServerSession> {
  const body: Record<string, string> = { username, password }
  if (captcha) {
    body.captchaAnswer = captcha.answer
    body.captchaToken = captcha.token
  }
  const response = await fetch(API_BASE + '/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    let payload: { error?: { message?: string }; captcha?: LoginCaptcha } | null = null
    try { payload = await response.json() } catch { payload = null }
    const message = payload?.error?.message
    if (payload?.captcha?.q && payload?.captcha?.token) {
      throw new CaptchaRequiredError(message || '请输入验证码后重试', payload.captcha)
    }
    if (response.status === 429) throw new Error(message || '登录过于频繁，请稍后再试')
    throw new Error(message || (response.status === 401 ? '用户名或密码错误' : '服务器登录失败'))
  }
  const session = parseSession(await response.json())
  saveSession(session)
  if (session.role === 'worker' && session.workspaceId) selectServerWorkspace(session.workspaceId)
  return session
}

export async function loadServerSession(): Promise<ServerSession | null> {
  const response = await fetch(API_BASE + '/auth/session', { credentials: 'same-origin' })
  if (response.status === 401) {
    clearSessionStorage()
    setRemoteSession(null)
    setRemoteWorkspace(null)
    return null
  }
  if (!response.ok) throw new Error('无法读取服务器会话')
  const session = parseSession(await response.json())
  saveSession(session)
  const workspace = sessionStorage.getItem(WORKSPACE_KEY)
  if (session.role === 'worker' && session.workspaceId) selectServerWorkspace(session.workspaceId)
  else if (workspace) setRemoteWorkspace(workspace)
  return session
}

export async function setServerPassword(password: string): Promise<ServerSession> {
  if (!password) throw new Error('密码不能为空')
  const csrfToken = sessionStorage.getItem(CSRF_KEY)
  const response = await fetch(API_BASE + '/auth/set-password', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-ProjectOS-CSRF': csrfToken } : {}) },
    body: JSON.stringify({ password }),
  })
  if (!response.ok) throw new Error(response.status === 400 ? '密码不能为空' : '首次设密失败')
  const session = parseSession(await response.json())
  saveSession(session)
  if (session.workspaceId) selectServerWorkspace(session.workspaceId)
  return session
}

/**
 * 修改当前账号密码（管理员写 secret 文件，员工写账号库）。
 * 成功后会吊销服务端会话，调用方应引导用户用新密码重新登录。
 */
export async function changeServerPassword(currentPassword: string, newPassword: string): Promise<void> {
  const csrfToken = sessionStorage.getItem(CSRF_KEY)
  const response = await fetch(API_BASE + '/auth/change-password', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-ProjectOS-CSRF': csrfToken } : {}) },
    body: JSON.stringify({ currentPassword, newPassword }),
  })
  if (!response.ok) {
    let message = '修改密码失败'
    try {
      const body = (await response.json()) as { error?: { message?: string } }
      if (body?.error?.message) message = body.error.message
    } catch {
      /* 响应不是 JSON 时用默认文案 */
    }
    throw new Error(message)
  }
  sessionStorage.removeItem(SESSION_KEY)
  sessionStorage.removeItem(CSRF_KEY)
  setRemoteSession(null)
}

export async function listServerWorkspaces(): Promise<ServerWorkspace[]> {
  const response = await fetch(API_BASE + '/workspaces', { credentials: 'same-origin' })
  if (!response.ok) throw new Error('无法读取服务器工作区')
  return (await response.json() as { data: ServerWorkspace[] }).data
}

export async function createServerWorkspace(name: string): Promise<ServerWorkspace> {
  const csrfToken = sessionStorage.getItem(CSRF_KEY)
  const response = await fetch(API_BASE + '/workspaces', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-ProjectOS-CSRF': csrfToken } : {}) },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) throw new Error('创建服务器工作区失败')
  return (await response.json() as { data: ServerWorkspace }).data
}

export function selectServerWorkspace(id: string): void {
  if (!/^(legacy|[A-Za-z0-9_-]{24})$/.test(id)) throw new Error('服务器工作区编号无效')
  setRemoteWorkspace(id)
  sessionStorage.setItem(WORKSPACE_KEY, id)
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {}
  const csrfToken = sessionStorage.getItem(CSRF_KEY)
  const workspace = sessionStorage.getItem(WORKSPACE_KEY)
  if (csrfToken) headers['X-ProjectOS-CSRF'] = csrfToken
  if (workspace) headers['X-ProjectOS-Workspace'] = workspace
  return headers
}

export async function listEmployeeAccounts(): Promise<EmployeeAccount[]> {
  const response = await fetch(API_BASE + '/auth/accounts', { credentials: 'same-origin', headers: authHeaders() })
  if (!response.ok) throw new Error('无法读取员工账号状态')
  return (await response.json() as { data: EmployeeAccount[] }).data
}

export async function provisionEmployeeAccount(employeeId: string): Promise<{ employeeId: string; username: string; activationCode: string; mustSetPassword: boolean }> {
  const response = await fetch(API_BASE + '/auth/accounts', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ employeeId }),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: { message?: string } }
    throw new Error(body.error?.message ?? '生成员工账号失败')
  }
  return (await response.json() as { data: { employeeId: string; username: string; activationCode: string; mustSetPassword: boolean } }).data
}

export async function setEmployeeAccountEnabled(employeeId: string, enabled: boolean): Promise<void> {
  const response = await fetch(API_BASE + '/auth/accounts/status', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ employeeId, enabled }),
  })
  if (!response.ok) throw new Error(enabled ? '启用员工账号失败' : '停用员工账号失败')
}

export async function setEmployeeAccountPermissions(
  employeeId: string,
  view: string[],
  edit: string[],
  actions?: WorkerActions,
  reason?: string,
): Promise<{ employeeId: string; view: string[]; edit: string[]; actions?: WorkerActions }> {
  const response = await fetch(API_BASE + '/auth/accounts/permissions', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ employeeId, view, edit, actions, reason: reason || undefined }),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: { message?: string } }
    throw new Error(body.error?.message ?? '保存员工权限失败')
  }
  return (await response.json() as { data: { employeeId: string; view: string[]; edit: string[]; actions?: WorkerActions } }).data
}

export async function logoutFromServer(): Promise<void> {
  const csrf = sessionStorage.getItem(CSRF_KEY)
  await fetch(API_BASE + '/auth/logout', {
    method: 'POST', credentials: 'same-origin',
    headers: csrf ? { 'X-ProjectOS-CSRF': csrf } : {},
  })
  setRemoteSession(null)
  setRemoteWorkspace(null)
  clearSessionStorage()
}

/** 兼容管理员既有工作区激活调用。 */
export function activateSession(sessionOrCsrf: ServerSession | string, workspaceId?: string): void {
  if (typeof sessionOrCsrf === 'string') {
    const session: ServerSession = { username: 'admin', csrfToken: sessionOrCsrf, role: 'admin', employeeId: null, workspaceId: workspaceId ?? null, mustSetPassword: false, weakPassword: false, permissions: null }
    saveSession(session)
    if (workspaceId) selectServerWorkspace(workspaceId)
    return
  }
  saveSession(sessionOrCsrf)
  // 管理员会话本身没有固定工作区；ConnectionGate 会把用户选择的
  // workspaceId 作为第二个参数传入，必须优先写入远程数据层请求头。
  const selectedWorkspace = workspaceId ?? sessionOrCsrf.workspaceId
  if (selectedWorkspace) selectServerWorkspace(selectedWorkspace)
}
